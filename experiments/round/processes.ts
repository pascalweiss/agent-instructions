/*
 * Running a CLI the way every round has run it since the eighth: with an environment of its
 * own, never the caller's, so neither a live provider directory nor a variable that moves
 * one can reach it (`docs/PROVIDERS.md`, "Empirical verification").
 */

import { spawn, type ChildProcess } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { delimiter, join } from "node:path";

import type { Expectation } from "./outputs.ts";

export type Environment = Readonly<Record<string, string>>;

/** Where a CLI runs: a home of its own and a repository beside it. */
export interface Workspace {
  readonly home: string;
  readonly repository: string;
  /** For what the probe itself writes, and the CLI's temporary directory. */
  readonly scratch: string;
}

export interface Finished {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Raised when a CLI gave no usable answer, which is not the answer "not loaded". */
export class NoAnswerError extends Error {}

const running = new Set<ChildProcess>();
let stopping = false;

/** Where a compiled file lies in a workspace. */
export function locateIn(
  workspace: Pick<Workspace, "home" | "repository">,
  { scope, path }: Pick<Expectation, "scope" | "path">,
): string {
  return join(scope === "repository" ? workspace.repository : workspace.home, path);
}

/** The whole environment of a probed CLI, its temporary directory in the workspace too. */
export function cleanEnvironment(workspace: Workspace, extra: Environment = {}): Environment {
  const user = process.env["USER"] ?? "probe";
  return {
    HOME: workspace.home,
    TMPDIR: workspace.scratch,
    USER: user,
    LOGNAME: user,
    PATH: process.env["PATH"] ?? "",
    TERM: "dumb",
    LANG: "en_US.UTF-8",
    ...extra,
  };
}

/** The first executable of that name on the PATH, or undefined where it is not installed. */
export function findExecutable(name: string, path = process.env["PATH"] ?? ""): string | undefined {
  for (const directory of path.split(delimiter)) {
    if (directory === "") continue;
    const candidate = join(directory, name);
    try {
      accessSync(candidate, constants.X_OK);
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // Not here; the next directory may have it.
    }
  }
  return undefined;
}

/** Starts a process in a group of its own, so that stopping it stops its children too. */
export function start(
  command: string,
  args: readonly string[],
  options: { cwd: string; env: Environment },
): ChildProcess {
  if (stopping) throw new NoAnswerError("the probe is stopping");
  const child = spawn(command, args, {
    cwd: options.cwd,
    env: options.env,
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
  running.add(child);
  return child;
}

export function stop(child: ChildProcess, signal: NodeJS.Signals = "SIGKILL"): void {
  running.delete(child);
  if (child.pid === undefined) return;
  try {
    process.kill(-child.pid, signal);
  } catch {
    // The group is gone already, which is what was asked for.
  }
}

/** Stops whatever is still running and lets nothing new start. */
export function stopAll(): void {
  stopping = true;
  for (const child of [...running]) stop(child);
}

/**
 * Runs a CLI to its end. One that takes longer than `seconds` is stopped and gave no answer,
 * unless `partial` says that what it did until then is worth having.
 */
export function run(
  command: string,
  args: readonly string[],
  options: { cwd: string; env: Environment; seconds?: number; partial?: boolean },
): Promise<Finished> {
  return new Promise((resolve, reject) => {
    const child = start(command, args, options);
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let timedOut = false;
    child.stdout?.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr?.on("data", (chunk: Buffer) => err.push(chunk));
    const seconds = options.seconds ?? 60;
    const timer = setTimeout(() => {
      timedOut = true;
      stop(child);
      // A helper outside the group would hold the pipes open, and with them this promise.
      child.stdout?.destroy();
      child.stderr?.destroy();
    }, seconds * 1000);
    child.on("error", (error) => {
      clearTimeout(timer);
      running.delete(child);
      reject(new NoAnswerError(`${command} did not start: ${error.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      // A CLI may leave a helper behind in its group.
      stop(child);
      if (timedOut && options.partial !== true) {
        reject(new NoAnswerError(`${command} ${args[0] ?? ""} did not end within ${seconds} seconds`));
        return;
      }
      resolve({
        code,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
      });
    });
  });
}

/** The version a CLI prints, on one line. */
export async function versionOf(command: string, workspace: Workspace, extra: Environment = {}): Promise<string> {
  const { stdout, stderr } = await run(command, ["--version"], {
    cwd: workspace.repository,
    env: cleanEnvironment(workspace, extra),
    seconds: 20,
  });
  const line = `${stdout}\n${stderr}`.split("\n").find((candidate) => candidate.trim() !== "");
  if (line === undefined) throw new NoAnswerError(`${command} --version printed nothing`);
  return line.trim();
}

/** Every string in a JSON value, joined: what a model would read, free of JSON's escapes. */
export function textIn(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(textIn).join("\n");
  if (typeof value === "object" && value !== null) return Object.values(value).map(textIn).join("\n");
  return "";
}
