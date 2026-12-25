/*
 * Antigravity: `agy agent` lists subagents, and rules and skills are read from the request
 * agy sends to a recording endpoint, set as its LLM gateway so that it needs no login.
 *
 * **The gateway half has not been run against a real agy yet** (`docs/PROVIDERS.md`,
 * "Running a round"): the variables are the ones the binary of agy 1.6.4 names, and what
 * its request looks like is taken from what earlier rounds saw agy quote. A run in which
 * agy sends nothing therefore ends as "no answer", never as "not loaded".
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { recordingEndpoint } from "./endpoint.ts";
import { marker, ruleMarkers, SCOPES, skillMarker, type Copies, type Expectation } from "./outputs.ts";
import { cleanEnvironment, locateIn, NoAnswerError, run, type Workspace } from "./processes.ts";
import type { Judgement, ProviderProbe } from "./provider.ts";

/** What macOS shows for an agy whose home has no login keychain. */
export const KEYCHAIN_WARNING = [
  "agy in a scratch home opens the macOS dialog \"Keychain Not Found\", possibly several times.",
  "Only Cancel is safe there: \"Reset To Defaults\" resets your login keychain.",
  "Leave agy out with --skip agy.",
];

const MODEL = "probe-model";

export interface AntigravityAnswer {
  /** The output of `agy --new-project agent`. */
  readonly agents: string;
  /** The requests of a session with a prompt that names nothing. */
  readonly session: readonly string[];
  /** The requests of a session started with `/<name>`, by that name. */
  readonly commands: ReadonlyMap<string, readonly string[]>;
}

/** The rules in a request, each with the source agy names: a path, or `user_global`. */
export function taggedRules(request: string): { source: string; text: string }[] {
  return [...request.matchAll(/<RULE\[([^\]]+)\]>([\s\S]*?)<\/RULE\[[^\]]+\]>/g)].map((match) => ({
    source: match[1] ?? "",
    text: match[2] ?? "",
  }));
}

export function judgeAntigravity(
  answer: AntigravityAnswer,
  expectations: readonly Expectation[],
  locate: (expectation: Expectation) => string,
): Judgement[] {
  const { session } = answer;
  if (session.length === 0) throw new NoAnswerError("agy sent no request to the recording endpoint");
  const rules = session.flatMap(taggedRules);
  const sent = (rule: string): boolean => session.some((text) => text.includes(rule));
  if (rules.length === 0 && expectations.some((each) => each.kind === "rules" && ruleMarkers(each).some(sent))) {
    throw new NoAnswerError("agy sent the rules without the tags that name their files");
  }
  if (expectations.some(({ kind }) => kind === "subagent") && answer.agents.trim() === "") {
    throw new NoAnswerError("agy agent printed nothing");
  }
  return expectations.map((expectation) => {
    const { kind, name, scope } = expectation;
    switch (kind) {
      case "rules": {
        const file = locate(expectation);
        // The global entry file is tagged as such, every other rule with its path.
        const own = rules.filter(({ source }) =>
          source === file || (expectation.path === ".gemini/GEMINI.md" && source === "user_global"));
        const loaded = ruleMarkers(expectation).every((rule) => own.some(({ text }) => text.includes(rule)));
        return { expectation, loaded };
      }
      case "skill":
        return { expectation, loaded: sent(skillMarker(expectation)) };
      case "command": {
        // The copy of a command is kept from the model, so it is invoked instead of listed.
        const requests = answer.commands.get(name) ?? [];
        return {
          expectation,
          loaded: requests.some((text) => text.includes(marker(scope, "COMMAND-BODY"))),
          ...(requests.length === 0 ? { unanswered: `agy sent no request for /${name}` } : {}),
        };
      }
      case "subagent":
        return { expectation, loaded: new RegExp(`(^|[^\\w-])${name}($|[^\\w-])`, "m").test(answer.agents) };
    }
  });
}

/** Which copies of the duplicate skill a session was offered, by their descriptions. */
export function duplicateCopies(requests: readonly string[]): Copies {
  if (requests.length === 0) throw new NoAnswerError("agy sent no request to the recording endpoint");
  return new Set(
    SCOPES.filter((scope) => requests.some((text) => text.includes(marker(scope, "DUPE-LISTED")))),
  );
}

async function requestsOf(command: string, workspace: Workspace, prompt: string): Promise<string[]> {
  const endpoint = await recordingEndpoint({
    object: "list",
    data: [{ id: MODEL, object: "model" }],
    models: [{ name: `models/${MODEL}`, supportedGenerationMethods: ["generateContent"] }],
  });
  try {
    await run(
      command,
      ["--new-project", "--no-server", "--model", MODEL, "--print-timeout", "30s", "-p", prompt],
      {
        cwd: workspace.repository,
        env: cleanEnvironment(workspace, {
          ...antigravity.environment,
          AGY_LLM_GATEWAY_URL: endpoint.url,
          AGY_LLM_GATEWAY_API_KEY: "none",
          AGY_LLM_GATEWAY_MODELS: MODEL,
        }),
        seconds: 45,
        partial: true,
      },
    );
    return endpoint.requests();
  } finally {
    await endpoint.close();
  }
}

export const antigravity: ProviderProbe = {
  provider: "antigravity",
  command: "agy",
  environment: { AGY_CLI_DISABLE_AUTO_UPDATE: "true" },
  // Without the marker agy takes the home for a new installation and moves directories in it.
  prepare: ({ home }) => {
    mkdirSync(join(home, ".gemini", "config"), { recursive: true });
    writeFileSync(join(home, ".gemini", "config", ".migrated"), "");
  },
  ask: async (command, workspace, expectations) => {
    // The first run decides whether the gateway answers at all, before any other is started.
    const session = await requestsOf(command, workspace, "x");
    if (session.length === 0) throw new NoAnswerError("agy sent no request to the recording endpoint");
    let agents = "";
    if (expectations.some(({ kind }) => kind === "subagent")) {
      const listed = await run(command, ["--new-project", "agent"], {
        cwd: workspace.repository,
        env: cleanEnvironment(workspace, antigravity.environment),
        seconds: 30,
      });
      if (listed.code !== 0) throw new NoAnswerError(`agy agent ended with exit code ${listed.code}`);
      agents = listed.stdout;
    }
    const commands = new Map<string, readonly string[]>();
    for (const { kind, name } of expectations) {
      if (kind === "command") commands.set(name, await requestsOf(command, workspace, `/${name}`));
    }
    return judgeAntigravity({ agents, session, commands }, expectations, (expectation) =>
      locateIn(workspace, expectation));
  },
  askDuplicate: async (command, workspace) => duplicateCopies(await requestsOf(command, workspace, "x")),
};
