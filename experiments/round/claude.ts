/*
 * Claude Code: the `init` event lists skills, commands and subagents, an
 * `InstructionsLoaded` hook names every rules file, and both come before the login check
 * (`docs/PROVIDERS.md`, "Claude Code: skills", "Claude Code: entry file").
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Expectation } from "./outputs.ts";
import { cleanEnvironment, locateIn, NoAnswerError, run } from "./processes.ts";
import type { Judgement, ProviderProbe } from "./provider.ts";

export interface ClaudeAnswer {
  /** The standard output of `--output-format stream-json`. */
  readonly events: string;
  /** The payload of each `InstructionsLoaded` hook. */
  readonly hooks: readonly string[];
  readonly debugLog: string;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry) => typeof entry === "string") : [];
}

function initEvent(events: string): Record<string, unknown> {
  for (const line of events.split("\n")) {
    try {
      const event = JSON.parse(line) as Record<string, unknown>;
      if (event["type"] === "system" && event["subtype"] === "init") return event;
    } catch {
      // Not an event.
    }
  }
  throw new NoAnswerError("Claude Code printed no init event");
}

export function judgeClaude(
  answer: ClaudeAnswer,
  expectations: readonly Expectation[],
  locate: (expectation: Expectation) => string,
): Judgement[] {
  const init = initEvent(answer.events);
  for (const key of ["skills", "agents", "slash_commands"]) {
    if (!Array.isArray(init[key])) throw new NoAnswerError(`Claude Code's init event has no list "${key}"`);
  }
  const listed = {
    skill: strings(init["skills"]),
    subagent: strings(init["agents"]),
    command: strings(init["slash_commands"]),
  };
  const files = new Set(
    answer.hooks.map((payload) => (JSON.parse(payload) as { file_path?: unknown }).file_path),
  );
  // Neither loaded nor refused: the hook or the log has changed, and says nothing of a path.
  const asksRules = expectations.some(({ kind }) => kind === "rules");
  if (asksRules && files.size === 0 && !answer.debugLog.includes("not loading ")) {
    throw new NoAnswerError("Claude Code ran no InstructionsLoaded hook and logged no reason");
  }
  return expectations.map((expectation) => {
    if (expectation.kind !== "rules") {
      return { expectation, loaded: listed[expectation.kind].includes(expectation.name) };
    }
    const file = locate(expectation);
    if (files.has(file)) return { expectation, loaded: true };
    const reason = answer.debugLog.split("\n").find((line) => line.includes(`not loading ${file}:`));
    return {
      expectation,
      loaded: false,
      ...(reason === undefined ? {} : { reason: reason.slice(reason.indexOf("not loading")) }),
    };
  });
}

export const claude: ProviderProbe = {
  provider: "claude",
  command: "claude",
  // An update would change the installation the round is about, outside the scratch directory.
  environment: { DISABLE_AUTOUPDATER: "1" },
  ask: async (command, workspace, expectations) => {
    const hooks = join(workspace.scratch, "hooks");
    const log = join(workspace.scratch, "claude-debug.log");
    mkdirSync(hooks);
    // One file per call, since hooks of one event may run at the same time.
    const hook = { type: "command", command: `cat > "$(mktemp '${hooks}/XXXXXX')"` };
    const settings = join(workspace.scratch, "claude-settings.json");
    writeFileSync(settings, JSON.stringify({ hooks: { InstructionsLoaded: [{ hooks: [hook] }] } }));
    // Claude Code keeps a directory per project in a place of its own, whatever TMPDIR says.
    const environment = { ...claude.environment, CLAUDE_CODE_TMPDIR: workspace.scratch };
    const { stdout } = await run(
      command,
      ["-p", "x", "--output-format", "stream-json", "--verbose", "--settings", settings, "--debug-file", log],
      { cwd: workspace.repository, env: cleanEnvironment(workspace, environment) },
    );
    return judgeClaude(
      {
        events: stdout,
        hooks: readdirSync(hooks).map((name) => readFileSync(join(hooks, name), "utf8")),
        debugLog: existsSync(log) ? readFileSync(log, "utf8") : "",
      },
      expectations,
      (expectation) => locateIn(workspace, expectation),
    );
  },
};
