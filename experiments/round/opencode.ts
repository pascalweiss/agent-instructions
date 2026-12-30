/*
 * OpenCode: a private server lists skills with their files, commands and subagents, and
 * the request sent to a recording endpoint holds the rules (`docs/PROVIDERS.md`,
 * "OpenCode: skills", "OpenCode: entry file").
 */

import { setTimeout as sleep } from "node:timers/promises";

import { copiesAmong } from "./codex.ts";
import { recordingEndpoint } from "./endpoint.ts";
import { ruleMarkers, type Expectation } from "./outputs.ts";
import {
  cleanEnvironment, locateIn, NoAnswerError, run, start, stop, type Workspace,
} from "./processes.ts";
import type { Judgement, ProviderProbe } from "./provider.ts";

const LISTS = ["skill", "command", "agent"] as const;
type List = (typeof LISTS)[number];

/** An entry the CLI ships in each list. Until it is there, the list is still filling. */
const BUILT_IN: Readonly<Record<List, string>> = { skill: "OpenCode", command: "init", agent: "Build" };

export interface Listed {
  readonly name: string;
  readonly path?: string;
}

export type Listings = Readonly<Record<List, readonly Listed[]>>;

/** The entries of one `opencode api <list>.list` answer, or undefined while it is not ready. */
export function listing(list: List, output: string): readonly Listed[] | undefined {
  try {
    const { data } = JSON.parse(output) as { data?: unknown };
    if (!Array.isArray(data)) return undefined;
    const entries = data as readonly Listed[];
    return entries.some(({ name }) => name === BUILT_IN[list]) ? entries : undefined;
  } catch {
    return undefined;
  }
}

/** What each rules file contributed to a request, by the path OpenCode names before it. */
export function instructionsIn(request: string): Map<string, string> {
  const parts = request.split(/^Instructions from: /m).slice(1);
  return new Map(
    parts.map((part) => {
      const end = part.indexOf("\n");
      return [part.slice(0, end).trim(), part.slice(end)];
    }),
  );
}

export function judgeOpenCode(
  listings: Listings,
  requests: readonly string[],
  expectations: readonly Expectation[],
  locate: (expectation: Expectation) => string,
): Judgement[] {
  if (requests.length === 0) throw new NoAnswerError("OpenCode sent no request to the recording endpoint");
  const instructions = new Map(requests.flatMap((request) => [...instructionsIn(request)]));
  const sent = (rule: string): boolean => requests.some((request) => request.includes(rule));
  if (instructions.size === 0 && expectations.some((each) => each.kind === "rules" && ruleMarkers(each).some(sent))) {
    throw new NoAnswerError("OpenCode sent the rules without naming the files they came from");
  }
  return expectations.map((expectation) => {
    const { kind, name } = expectation;
    const file = locate(expectation);
    switch (kind) {
      case "rules": {
        const text = instructions.get(file) ?? "";
        return { expectation, loaded: ruleMarkers(expectation).every((rule) => text.includes(rule)) };
      }
      case "skill":
        return { expectation, loaded: listings.skill.some(({ path }) => path === file) };
      case "command":
        return { expectation, loaded: listings.command.some((entry) => entry.name === name) };
      case "subagent":
        return { expectation, loaded: listings.agent.some((entry) => entry.name === name) };
    }
  });
}

/** Runs `use` against a server of its own, never the background service of the machine. */
async function withServer<T>(
  command: string,
  workspace: Workspace,
  use: (read: (list: List) => Promise<string>) => Promise<T>,
): Promise<T> {
  const env = cleanEnvironment(workspace, opencode.environment);
  const cwd = workspace.repository;
  const server = start(command, ["serve", "--hostname", "127.0.0.1", "--port", "0"], { cwd, env });
  try {
    let output = "";
    let failed = false;
    server.stdout?.on("data", (chunk: Buffer) => (output += chunk.toString("utf8")));
    server.stderr?.on("data", (chunk: Buffer) => (output += chunk.toString("utf8")));
    server.on("error", () => (failed = true));
    const deadline = Date.now() + 20_000;
    for (;;) {
      const url = /listening on (http:\/\/\S+)/.exec(output)?.[1];
      const password = /password:? (\S+)/.exec(output)?.[1];
      if (url !== undefined && password !== undefined) {
        return await use(async (list) => {
          const { stdout } = await run(
            command,
            ["api", `${list}.list`, "--server", url, "--param", `location[directory]=${cwd}`],
            { cwd, env: { ...env, OPENCODE_PASSWORD: password }, seconds: 15 },
          );
          return stdout;
        });
      }
      if (failed || server.exitCode !== null || Date.now() > deadline) {
        throw new NoAnswerError("opencode serve did not name its address and password");
      }
      await sleep(50);
    }
  } finally {
    stop(server);
  }
}

/** Reads a list until three reads in a row agree: it fills after the server has started. */
async function settled(list: List, read: (list: List) => Promise<string>): Promise<readonly Listed[]> {
  const deadline = Date.now() + 30_000;
  let previous = "";
  let agreeing = 0;
  while (Date.now() < deadline) {
    const output = await read(list);
    const entries = listing(list, output);
    agreeing = entries !== undefined && output === previous ? agreeing + 1 : 1;
    previous = output;
    if (entries !== undefined && agreeing >= 3) return entries;
    await sleep(100);
  }
  throw new NoAnswerError(`opencode api ${list}.list did not settle on a list with its built-in entries`);
}

async function requestsOf(command: string, workspace: Workspace): Promise<string[]> {
  const endpoint = await recordingEndpoint();
  try {
    const config = {
      provider: {
        probe: {
          npm: "@ai-sdk/openai-compatible",
          name: "probe",
          options: { baseURL: `${endpoint.url}/v1`, apiKey: "none" },
          models: { probe: { name: "probe" } },
        },
      },
      model: "probe/probe",
    };
    await run(command, ["run", "--standalone", "--model", "probe/probe", "x"], {
      cwd: workspace.repository,
      // Not a file, which would join the compiled output being probed.
      env: cleanEnvironment(workspace, {
        ...opencode.environment,
        OPENCODE_CONFIG_CONTENT: JSON.stringify(config),
      }),
      partial: true,
    });
    return endpoint.requests();
  } finally {
    await endpoint.close();
  }
}

export const opencode: ProviderProbe = {
  provider: "opencode",
  command: "opencode",
  // As for Claude Code: no update of the installation being probed.
  environment: { OPENCODE_DISABLE_AUTOUPDATE: "1" },
  ask: async (command, workspace, expectations) => {
    const listings = await withServer(command, workspace, async (read) => ({
      skill: await settled("skill", read),
      command: await settled("command", read),
      agent: await settled("agent", read),
    }));
    const requests = await requestsOf(command, workspace);
    return judgeOpenCode(listings, requests, expectations, (expectation) => locateIn(workspace, expectation));
  },
  askDuplicate: (command, workspace) =>
    withServer(command, workspace, async (read) => {
      const files = (await settled("skill", read)).flatMap(({ path }) => (path === undefined ? [] : [path]));
      return copiesAmong(new Set(files), workspace);
    }),
};
