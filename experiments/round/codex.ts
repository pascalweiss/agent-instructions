/*
 * Codex: `codex debug prompt-input` renders everything the model would be sent, offline
 * and without a login (`docs/PROVIDERS.md`, "Codex: entry file", "Codex: skills").
 */

import { DUPLICATE_SKILL, marker, ruleMarkers, SCOPES, type Copies, type Expectation, type Scope } from "./outputs.ts";
import { cleanEnvironment, locateIn, NoAnswerError, run, textIn, type Workspace } from "./processes.ts";
import type { Judgement, ProviderProbe } from "./provider.ts";

/** The files of the skills Codex lists, its aliases for the skill roots resolved. */
export function codexSkills(text: string): Set<string> {
  // Codex ships skills of its own, so a prompt without the list is a format this cannot read.
  if (!text.includes("### Available skills")) {
    throw new NoAnswerError("codex debug prompt-input lists no skills at all, not even its own");
  }
  const roots = new Map(
    [...text.matchAll(/^- `(\w+)` = `([^`]+)`$/gm)].map((match) => [match[1] ?? "", match[2] ?? ""]),
  );
  const files = [...text.matchAll(/^- .*\(file: ([^)]+)\)$/gm)].map((match) => {
    const file = match[1] ?? "";
    const [alias = "", ...rest] = file.split("/");
    const root = roots.get(alias);
    return root === undefined ? file : [root, ...rest].join("/");
  });
  if (files.length === 0 || files.some((file) => !file.startsWith("/"))) {
    throw new NoAnswerError("codex debug prompt-input lists its skills in a form the probe cannot read");
  }
  return new Set(files);
}

export function promptText(output: string): string {
  try {
    return textIn(JSON.parse(output));
  } catch {
    throw new NoAnswerError("codex debug prompt-input printed no JSON");
  }
}

export function judgeCodex(
  output: string,
  expectations: readonly Expectation[],
  locate: (expectation: Expectation) => string,
): Judgement[] {
  const text = promptText(output);
  const skills = codexSkills(text);
  if (expectations.some(({ kind }) => kind === "subagent") && !text.includes("Available roles:")) {
    throw new NoAnswerError("codex debug prompt-input lists no roles at all, not even its own");
  }
  return expectations.map((expectation) => {
    if (expectation.kind === "rules") {
      return { expectation, loaded: ruleMarkers(expectation).every((rule) => text.includes(rule)) };
    }
    if (expectation.kind === "subagent") {
      return { expectation, loaded: text.includes(marker(expectation.scope, "SUBAGENT-LISTED")) };
    }
    return { expectation, loaded: skills.has(locate(expectation)) };
  });
}

/** Which copies of the duplicate skill are among the files a CLI listed. */
export function copiesAmong(files: ReadonlySet<string>, workspace: Pick<Workspace, "home" | "repository">): Copies {
  const roots: Record<Scope, string> = { repository: workspace.repository, machine: workspace.home };
  return new Set(
    SCOPES.filter((scope) =>
      [...files].some((file) => file.startsWith(`${roots[scope]}/`) && file.endsWith(`/${DUPLICATE_SKILL}/SKILL.md`)),
    ),
  );
}

async function prompt(command: string, workspace: Workspace): Promise<string> {
  const { stdout } = await run(command, ["debug", "prompt-input"], {
    cwd: workspace.repository,
    env: cleanEnvironment(workspace, codex.environment),
  });
  return stdout;
}

export const codex: ProviderProbe = {
  provider: "codex",
  command: "codex",
  environment: {},
  ask: async (command, workspace, expectations) =>
    judgeCodex(await prompt(command, workspace), expectations, (expectation) => locateIn(workspace, expectation)),
  askDuplicate: async (command, workspace) =>
    copiesAmong(codexSkills(promptText(await prompt(command, workspace))), workspace),
};
