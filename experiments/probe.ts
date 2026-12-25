/*
 * Asks every installed CLI what it loads of the files a compile writes, in a scratch
 * directory of its own. How to use it, and what to do with the answer, is in
 * `docs/PROVIDERS.md`, "Running a round".
 */

import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { MACHINE_MANIFEST_FILE, MACHINE_ROOT_VARIABLE, STATE_DIRECTORY } from "../src/global-locations.ts";
import { MANIFEST_PATH } from "../src/output-writer.ts";
import { antigravity, KEYCHAIN_WARNING } from "./round/antigravity.ts";
import { claude } from "./round/claude.ts";
import { codex } from "./round/codex.ts";
import { opencode } from "./round/opencode.ts";
import {
  DUPLICATE_SKILL, duplicateVerdict, expectationsFor, isEntryFile, PROVIDER_NAMES, SCOPES,
  type Copies, type Expectation, type Scope,
} from "./round/outputs.ts";
import {
  cleanEnvironment, findExecutable, locateIn, run, stopAll, versionOf, type Workspace,
} from "./round/processes.ts";
import type { Judgement, ProviderProbe } from "./round/provider.ts";
import { exitCode, report, type Outcome } from "./round/report.ts";

/** Antigravity last: it alone may need somebody at the screen. */
const PROBES: readonly ProviderProbe[] = [claude, codex, opencode, antigravity];
const DUPLICATE_RUNS = 5;

const USAGE = [
  "Usage: npm run probe -- [--skip <cli>]... [--omit <path>]...",
  "",
  "Compiles two fixtures, a repository and a machine source, into a scratch directory, runs",
  "every installed CLI against them, and reports which compiled files each one loaded.",
  "",
  `  --skip <cli>   Leave a CLI out: ${PROBES.map(({ command }) => command).join(", ")}`,
  "  --omit <path>  Delete a compiled file before the CLIs run, to see the probe report it;",
  "                 named as the report names it, ~/<path> for one of the machine target",
  "  -h, --help     Print this help",
  "",
  "Exit code: 0 when every CLI asked loaded everything, 1 when one did not or gave no",
  "answer or none was asked, 2 for a wrong argument.",
].join("\n");

/** A wrong argument that only shows once the fixtures are compiled. */
class ArgumentError extends Error {}

function refuse(message: string): never {
  console.error(`probe: ${message}\n\n${USAGE}`);
  process.exit(2);
}

function options(): { skip: readonly string[]; omit: readonly string[]; help: boolean } {
  try {
    const { values } = parseArgs({
      options: {
        skip: { type: "string", multiple: true, default: [] },
        omit: { type: "string", multiple: true, default: [] },
        help: { type: "boolean", short: "h", default: false },
      },
    });
    return values;
  } catch (error) {
    return refuse(error instanceof Error ? error.message : String(error));
  }
}

const { skip, omit, help } = options();
if (help) {
  console.log(USAGE);
  process.exit(0);
}
for (const name of skip) {
  if (!PROBES.some(({ command }) => command === name)) refuse(`--skip ${name} names no CLI`);
}

/*
 * Under the system's temporary directory and not under this repository, whose own AGENTS.md
 * every CLI would find on its way up. The real path, since that is what the CLIs report.
 */
const scratch = realpathSync(mkdtempSync(join(tmpdir(), "ai-probe-")));

/**
 * Stops what still runs and removes the scratch directory. A process that is just being
 * killed can create its directories once more behind the removal, so it is checked again.
 */
async function cleanUp(): Promise<void> {
  stopAll();
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      // Tried again below, and named if it stays.
    }
    await sleep(100);
    if (!existsSync(scratch)) return;
  }
  console.error(`probe: ${scratch} could not be removed`);
  process.exitCode = 1;
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.once(signal, () => {
    void cleanUp().then(() => process.exit(130));
  });
}

const compiled: Workspace = {
  home: join(scratch, "compiled", "home"),
  repository: join(scratch, "compiled", "repo"),
  scratch: join(scratch, "compiled", "tmp"),
};

/** Compiles both fixtures with this checkout's sources and returns what each compile wrote. */
async function compile(): Promise<Record<Scope, string[]>> {
  const fixtures = fileURLToPath(new URL("round/fixtures/", import.meta.url));
  const bin = fileURLToPath(new URL("../src/bin.ts", import.meta.url));
  const source = join(scratch, "machine-source");
  mkdirSync(compiled.home, { recursive: true });
  mkdirSync(compiled.scratch, { recursive: true });
  cpSync(join(fixtures, "repository"), compiled.repository, { recursive: true });
  cpSync(join(fixtures, "machine"), source, { recursive: true });
  const steps: [string, string[]][] = [
    ["git", ["init", "--quiet", compiled.repository]],
    [process.execPath, [bin, "compile", compiled.repository]],
    [process.execPath, [bin, "compile", "--machine", source]],
  ];
  for (const [command, args] of steps) {
    const { code, stdout, stderr } = await run(command, args, {
      cwd: scratch,
      env: cleanEnvironment(compiled, { [MACHINE_ROOT_VARIABLE]: source }),
    });
    if (code !== 0) throw new Error(`${command} ${args.join(" ")} failed:\n${stdout}${stderr}`);
  }
  const manifests: Record<Scope, string> = {
    repository: join(compiled.repository, MANIFEST_PATH),
    machine: join(compiled.home, STATE_DIRECTORY.defaultPath, MACHINE_MANIFEST_FILE),
  };
  const written = (path: string): string[] =>
    (JSON.parse(readFileSync(path, "utf8")) as { generated: string[] }).generated;
  return { repository: written(manifests.repository), machine: written(manifests.machine) };
}

/** A copy of the compiled output for one CLI to run in, without the paths in `remove`. */
function workspaceFor(name: string, remove: readonly CompiledFile[]): Workspace {
  const base = join(scratch, name);
  const workspace = { home: join(base, "home"), repository: join(base, "repo"), scratch: join(base, "tmp") };
  cpSync(compiled.home, workspace.home, { recursive: true });
  cpSync(compiled.repository, workspace.repository, { recursive: true });
  mkdirSync(workspace.scratch);
  for (const entry of remove) rmSync(locateIn(workspace, entry), { force: true });
  return workspace;
}

interface CompiledFile {
  readonly scope: Scope;
  readonly path: string;
}

/** A file as `--omit` names it; a shell has often expanded the `~` already. */
function omittedFile(argument: string): CompiledFile {
  for (const home of ["~/", `${homedir()}/`]) {
    if (argument.startsWith(home)) return { scope: "machine", path: argument.slice(home.length) };
  }
  return { scope: "repository", path: argument };
}

const sameFile = (one: CompiledFile, other: CompiledFile): boolean =>
  one.scope === other.scope && one.path === other.path;

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

async function probe(
  { provider, command, environment, prepare, ask, askDuplicate }: ProviderProbe,
  executable: string,
  files: readonly CompiledFile[],
  expectations: readonly Expectation[],
): Promise<Outcome> {
  const name = PROVIDER_NAMES[provider];
  let version: string | undefined;
  try {
    const own = expectations.filter((expectation) => expectation.provider === provider);
    const omitted = omit.map(omittedFile);
    /*
     * A CLI is shown its own files and the entry files only. Several listings give a name
     * and no path, so with another CLI's copy of the same skill beside it a listed name
     * would not say which of the two was read.
     */
    const foreign = files.filter((file) => !isEntryFile(file.path) && !own.some((each) => sameFile(each, file)));
    const workspace = workspaceFor(command, [...foreign, ...omitted]);
    prepare?.(workspace);
    version = await versionOf(executable, workspace, environment);
    const judgements: Judgement[] = await ask(
      executable,
      workspace,
      own.filter((expectation) => expectation.name !== DUPLICATE_SKILL),
    );
    // Each copy of the duplicate on its own first: beside the other, a CLI may hide it.
    for (const copy of own.filter((expectation) => expectation.name === DUPLICATE_SKILL)) {
      const others = own.filter((each) => each.name === DUPLICATE_SKILL && each !== copy);
      const alone = workspaceFor(`${command}-${copy.scope}-copy`, [...foreign, ...others, ...omitted]);
      prepare?.(alone);
      try {
        judgements.push(...(await ask(executable, alone, [copy])));
      } catch (error) {
        judgements.push({ expectation: copy, loaded: false, unanswered: reasonOf(error) });
      }
    }
    if (askDuplicate === undefined) return { name, status: "asked", version, judgements };

    // Everything a compile writes, as on a workstation: the question is which copy wins.
    const both = workspaceFor(`${command}-duplicate`, omitted);
    prepare?.(both);
    const runs: Copies[] = [];
    try {
      for (let count = 0; count < DUPLICATE_RUNS; count += 1) runs.push(await askDuplicate(executable, both));
    } catch (error) {
      const text = `no answer in run ${runs.length + 1}, ${reasonOf(error)}`;
      return { name, status: "asked", version, judgements, duplicate: { ok: false, text } };
    }
    return { name, status: "asked", version, judgements, duplicate: duplicateVerdict(runs) };
  } catch (error) {
    const reason = reasonOf(error);
    return { name, status: "no answer", ...(version === undefined ? {} : { version }), reason };
  }
}

async function main(): Promise<number> {
  const written = await compile();
  const files = SCOPES.flatMap((scope) => written[scope].map((path) => ({ scope, path })));
  for (const path of omit) {
    if (!files.some((file) => sameFile(file, omittedFile(path)))) {
      throw new ArgumentError(`--omit ${path} is not a compiled file`);
    }
  }
  const expectations = SCOPES.flatMap((scope) => expectationsFor(scope, written[scope]));

  const outcomeOf = async (candidate: ProviderProbe): Promise<Outcome> => {
    const name = PROVIDER_NAMES[candidate.provider];
    if (skip.includes(candidate.command)) return { name, status: "skipped", reason: "left out with --skip" };
    const executable = findExecutable(candidate.command);
    if (executable === undefined) {
      return { name, status: "skipped", reason: `${candidate.command} is not installed` };
    }
    if (candidate === antigravity && process.platform === "darwin") {
      console.error(KEYCHAIN_WARNING.map((line) => `warning: ${line}`).join("\n"));
    }
    return probe(candidate, executable, files, expectations);
  };
  const others = await Promise.all(PROBES.filter((each) => each !== antigravity).map(outcomeOf));
  const outcomes = [...others, await outcomeOf(antigravity)];
  console.log(report(outcomes));
  return exitCode(outcomes);
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(`probe: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = error instanceof ArgumentError ? 2 : 1;
} finally {
  await cleanUp();
}
