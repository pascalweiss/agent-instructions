/*
 * Which CLI is meant to read which compiled file, and how a run's findings are judged
 * against that.
 *
 * The files themselves come from the manifest a compile writes, never from a list here, so
 * the probe asks about what the compiler wrote and not about what somebody remembered. The
 * table below only names the readers. A written file no row covers is an error: a new
 * output nobody added here would otherwise go unprobed without a word.
 */

export const PROVIDERS = ["claude", "codex", "antigravity", "opencode"] as const;
export type Provider = (typeof PROVIDERS)[number];

export const PROVIDER_NAMES: Readonly<Record<Provider, string>> = {
  claude: "Claude Code",
  codex: "Codex",
  antigravity: "Antigravity",
  opencode: "OpenCode",
};

export type Scope = "repository" | "machine";
export const SCOPES: readonly Scope[] = ["repository", "machine"];

export type Kind = "rules" | "skill" | "command" | "subagent";

/** One compiled file one CLI is meant to load. */
export interface Expectation {
  readonly provider: Provider;
  readonly scope: Scope;
  /** As the manifest names it: relative to the repository, or to the home directory. */
  readonly path: string;
  readonly kind: Kind;
  /** The fragment's name, or the empty string for an entry file holding several. */
  readonly name: string;
}

/** The skill both targets have; which copy wins is a question of its own (`duplicateVerdict`). */
export const DUPLICATE_SKILL = "probe-dupe";

interface Row {
  readonly scope: Scope;
  /** The path, with the fragment's name as its one group where it has one. */
  readonly pattern: RegExp;
  readonly kind: Kind;
  readonly readers: readonly Provider[];
}

/*
 * A command is a skill file for the CLIs without commands of their own, which is what
 * `commandReaders` is for: OpenCode has its own command file and is not asked about that
 * copy. Nor is it asked about `.claude/skills/`, where its other copy lies: it lists one
 * file per skill and names the one in `.agents/skills/`.
 */
const commandReaders: readonly Provider[] = ["codex", "antigravity"];

const ROWS: readonly Row[] = [
  { scope: "repository", pattern: /^CLAUDE\.md$/, kind: "rules", readers: ["claude"] },
  { scope: "repository", pattern: /^AGENTS\.md$/, kind: "rules", readers: ["codex", "antigravity", "opencode"] },
  { scope: "repository", pattern: /^\.claude\/rules\/([^/]+)\.md$/, kind: "rules", readers: ["claude"] },
  { scope: "repository", pattern: /^\.agents\/rules\/([^/]+)\.md$/, kind: "rules", readers: ["antigravity"] },
  { scope: "repository", pattern: /^\.claude\/skills\/([^/]+)\/SKILL\.md$/, kind: "skill", readers: ["claude"] },
  { scope: "repository", pattern: /^\.agents\/skills\/([^/]+)\/SKILL\.md$/, kind: "skill", readers: ["codex", "antigravity", "opencode"] },
  { scope: "repository", pattern: /^\.claude\/commands\/([^/]+)\.md$/, kind: "command", readers: ["claude"] },
  { scope: "repository", pattern: /^\.opencode\/commands\/([^/]+)\.md$/, kind: "command", readers: ["opencode"] },
  { scope: "repository", pattern: /^\.claude\/agents\/([^/]+)\.md$/, kind: "subagent", readers: ["claude"] },
  { scope: "repository", pattern: /^\.agents\/agents\/([^/]+)\/agent\.md$/, kind: "subagent", readers: ["antigravity"] },
  { scope: "repository", pattern: /^\.opencode\/agents\/([^/]+)\.md$/, kind: "subagent", readers: ["opencode"] },
  { scope: "machine", pattern: /^\.claude\/CLAUDE\.md$/, kind: "rules", readers: ["claude"] },
  { scope: "machine", pattern: /^\.codex\/AGENTS\.md$/, kind: "rules", readers: ["codex"] },
  { scope: "machine", pattern: /^\.gemini\/GEMINI\.md$/, kind: "rules", readers: ["antigravity"] },
  { scope: "machine", pattern: /^\.config\/opencode\/AGENTS\.md$/, kind: "rules", readers: ["opencode"] },
  { scope: "machine", pattern: /^\.claude\/rules\/([^/]+)\.md$/, kind: "rules", readers: ["claude"] },
  { scope: "machine", pattern: /^\.gemini\/config\/rules\/([^/]+)\.md$/, kind: "rules", readers: ["antigravity"] },
  { scope: "machine", pattern: /^\.claude\/skills\/([^/]+)\/SKILL\.md$/, kind: "skill", readers: ["claude"] },
  { scope: "machine", pattern: /^\.agents\/skills\/([^/]+)\/SKILL\.md$/, kind: "skill", readers: ["codex", "opencode"] },
  { scope: "machine", pattern: /^\.gemini\/config\/skills\/([^/]+)\/SKILL\.md$/, kind: "skill", readers: ["antigravity"] },
  { scope: "machine", pattern: /^\.claude\/commands\/([^/]+)\.md$/, kind: "command", readers: ["claude"] },
  { scope: "machine", pattern: /^\.config\/opencode\/commands\/([^/]+)\.md$/, kind: "command", readers: ["opencode"] },
  { scope: "machine", pattern: /^\.claude\/agents\/([^/]+)\.md$/, kind: "subagent", readers: ["claude"] },
  { scope: "machine", pattern: /^\.codex\/agents\/([^/]+)\.toml$/, kind: "subagent", readers: ["codex"] },
  { scope: "machine", pattern: /^\.gemini\/config\/agents\/([^/]+)\/agent\.md$/, kind: "subagent", readers: ["antigravity"] },
  { scope: "machine", pattern: /^\.config\/opencode\/agents\/([^/]+)\.md$/, kind: "subagent", readers: ["opencode"] },
];

/**
 * What every CLI is meant to load of the files a compile wrote.
 *
 * @throws for a file no row covers.
 */
export function expectationsFor(scope: Scope, written: readonly string[]): Expectation[] {
  return written.flatMap((path) => {
    for (const row of ROWS) {
      const match = row.scope === scope ? row.pattern.exec(path) : null;
      if (match === null) continue;
      const name = match[1] ?? "";
      // A command's skill copy carries the command's name, and its file is a skill's.
      const command = row.kind === "skill" && name.endsWith("-command");
      const readers = command
        ? row.readers.filter((provider) => commandReaders.includes(provider))
        : row.readers;
      return readers.map((provider) => ({
        provider, scope, path, kind: command ? "command" : row.kind, name,
      }));
    }
    throw new Error(
      `the compiler wrote ${path} (${scope}), and the probe does not know which CLI reads it: ` +
        "add it to ROWS in experiments/round/outputs.ts",
    );
  });
}

/** Whether a compiled file is an entry file, which stays in every CLI's workspace. */
export function isEntryFile(path: string): boolean {
  return /(^|\/)(AGENTS|CLAUDE|GEMINI)\.md$/.test(path);
}

/** The marker a fixture fragment carries, in the form `experiments/round/fixtures/` has it. */
export function marker(
  scope: Scope,
  what: "RULE-CORE" | "RULE-PLAIN" | `${"SKILL" | "DUPE" | "COMMAND" | "SUBAGENT"}-${"LISTED" | "BODY"}`,
): string {
  return `MAGIC-${scope === "repository" ? "REPO" : "MACHINE"}-${what}`;
}

/** The marker a session shows for a skill it offers. */
export function skillMarker({ scope, name }: Expectation): string {
  return marker(scope, name === DUPLICATE_SKILL ? "DUPE-LISTED" : "SKILL-LISTED");
}

/** The markers of the rules a compiled rules file holds, by the fragment it was made of. */
export function ruleMarkers({ scope, name }: Expectation): string[] {
  const core = marker(scope, "RULE-CORE");
  const plain = marker(scope, "RULE-PLAIN");
  if (name === "") return [core, plain];
  return [name.endsWith("-core") ? core : plain];
}

/** Which copies of the duplicate skill one run loaded. */
export type Copies = ReadonlySet<Scope>;

/** Which copy a CLI loads, over several runs; one run says nothing about the next. */
export function duplicateVerdict(runs: readonly Copies[]): { ok: boolean; text: string } {
  const label = (copies: Copies): string =>
    copies.size === 2 ? "both copies" : copies.size === 0 ? "neither copy" : `the ${[...copies][0]} copy`;
  const counts = new Map<string, number>();
  for (const copies of runs) counts.set(label(copies), (counts.get(label(copies)) ?? 0) + 1);
  const ok = runs.length > 0 && runs.every((copies) => copies.size > 0);
  const [only] = counts.keys();
  const text =
    counts.size === 1 && only !== undefined
      ? `${only}, in ${runs.length} of ${runs.length} runs`
      : `varies: ${[...counts].map(([what, count]) => `${what} in ${count}`).join(", ")} of ${runs.length} runs`;
  return { ok, text };
}
