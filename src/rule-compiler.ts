import { posix } from "node:path";

import type { Fragment } from "./fragments.ts";
import {
  MACHINE_CLAUDE_DIR,
  MACHINE_CODEX_DIR,
  MACHINE_GEMINI_CONFIG_DIR,
  MACHINE_GEMINI_DIR,
  MACHINE_OPENCODE_CONFIG_DIR,
} from "./global-locations.ts";
import { normalizeBody, type OutputFile } from "./rendering.ts";

/**
 * The Rule Compiler (ADR-001): renders `kind: rule` fragments into every provider's
 * own full native structure.
 *
 * Two shapes exist among the four providers (`docs/PROVIDERS.md`, "Entry files", "Rules
 * directories"). Claude Code and Antigravity load an entry file plus a rules directory;
 * Codex and OpenCode load one entry file and nothing else. So a `core: true` fragment
 * becomes part of Claude's entry file, a `core: false` fragment becomes one of its rules
 * files, and `AGENTS.md` gets every fragment inline because there is nowhere else for
 * Codex and OpenCode to find it. Antigravity reads `AGENTS.md` too, and gets every
 * fragment as its own rules file as well, since it reads only so much of any one file
 * (ADR-011). Every rule reaches every provider; `core` only decides where Claude keeps
 * it.
 *
 * This module renders and names; it never writes. Keeping the rendering pure is what
 * lets the Output Writer (`src/output-writer.ts`) decide what actually changes on
 * disk, the Check Engine (`src/check.ts`) diff it without touching the target, and the
 * machine-level mapping send the same rendering to different paths (ADR-003).
 */

/*
 * The three constants below are the repository mapping's vocabulary, not universal
 * ones. The machine-level mapping declares its own, further down.
 */

/** Claude Code's entry file, at the target's root. */
export const CLAUDE_ENTRY_FILE = "CLAUDE.md";

/** The entry file Codex, Antigravity and OpenCode read, at the target's root. */
export const AGENTS_FILE = "AGENTS.md";

/** The directory Claude Code auto-loads every `.md` file from, relative to the root. */
export const CLAUDE_RULES_DIR = ".claude/rules";

/**
 * Antigravity's own rules directory, one file per rule, each loaded at session start when
 * it declares `trigger: always_on` (`docs/PROVIDERS.md`, "Antigravity: rules directory";
 * ADR-011).
 *
 * Written beside `AGENTS.md`, which Antigravity also reads, because it limits both each
 * rule file and the always-on rules in all ("Antigravity: limits"): one file per rule is
 * the shape that gets the most of them in, and past the budget Antigravity's own pointers
 * take over. The part of `AGENTS.md` it reads as well is a duplicate this mapping accepts
 * (ADR-011).
 */
export const AGENTS_RULES_DIR = ".agents/rules";

/** The frontmatter that makes an Antigravity rule file load at session start. */
const ALWAYS_ON_FRONTMATTER = "---\ntrigger: always_on\n---\n";

/** Codex's default `project_doc_max_bytes` (`docs/PROVIDERS.md`, "Codex: limits"). */
export const CODEX_DEFAULT_DOC_BYTES = 32 * 1024;

/** The `project_doc_max_bytes` this tool recommends wherever Codex runs (ADR-011). */
export const CODEX_RECOMMENDED_DOC_BYTES = 256 * 1024;

/**
 * Antigravity's always-on rules budget as bytes of ordinary prose, this tool's estimate
 * of the token budget in `docs/PROVIDERS.md`, "Antigravity: limits".
 */
export const ANTIGRAVITY_RULES_BYTES = 60_000;

/*
 * The machine-level mapping's vocabulary (ADR-003). Every path is relative to a home
 * directory and starts with the provider directory it lies in, which is resolved per run
 * (`src/global-locations.ts`), so nothing here is written inside the machine source and
 * nothing names where a directory really is on a given machine.
 */

/** Claude Code's global entry file (`docs/PROVIDERS.md`, "Claude Code: machine-level paths"). */
export const MACHINE_CLAUDE_ENTRY_FILE = posix.join(MACHINE_CLAUDE_DIR, CLAUDE_ENTRY_FILE);

/** The directory Claude Code auto-loads every `.md` file from at the machine level. */
export const MACHINE_RULES_DIR = posix.join(MACHINE_CLAUDE_DIR, "rules");

/**
 * OpenCode's own global entry file (`docs/PROVIDERS.md`, "OpenCode: machine-level
 * paths").
 */
export const MACHINE_OPENCODE_FILE = posix.join(MACHINE_OPENCODE_CONFIG_DIR, "AGENTS.md");

/**
 * Antigravity's own global entry file (`docs/PROVIDERS.md`, "Antigravity: machine-level
 * paths").
 */
export const MACHINE_GEMINI_FILE = posix.join(MACHINE_GEMINI_DIR, "GEMINI.md");

/**
 * Antigravity's global rules directory, the machine-level twin of `AGENTS_RULES_DIR`.
 *
 * Under `~/.gemini/config/`, where agy keeps its global customizations
 * (`docs/PROVIDERS.md`, "Antigravity: machine-level paths"). The prefix stops at `rules`,
 * since `~/.gemini/config/` also holds Antigravity's own configuration and credentials.
 */
export const MACHINE_GEMINI_RULES_DIR = posix.join(MACHINE_GEMINI_CONFIG_DIR, "rules");

/**
 * Codex's own global entry file, and the row AINST-25 added.
 *
 * Long recorded as "no global convention confirmed", which was true of the evidence and
 * not of the CLI: running Codex showed it reading this file (`docs/PROVIDERS.md`, "Codex:
 * machine-level paths").
 */
export const MACHINE_CODEX_FILE = posix.join(MACHINE_CODEX_DIR, "AGENTS.md");

/**
 * The global rules files of the three providers that read every rule inline, each the
 * whole of `AGENTS.md`'s rendering. Onboarding claims each while it holds nothing and
 * refuses it while it holds content (`src/onboarding-shape.ts`, ADR-003).
 */
export const MACHINE_GLOBAL_RULES_FILES: readonly string[] = [
  MACHINE_OPENCODE_FILE,
  MACHINE_GEMINI_FILE,
  MACHINE_CODEX_FILE,
];

const RULE_FILE_EXTENSION = ".md";

export interface RenderedRuleFile {
  /** The fragment's name, which is the rules file's base name. */
  name: string;
  /**
   * Where the fragment was authored, relative to the authoring area.
   *
   * Carried through so a later stage can name the fragment and not only the output
   * path it refused to write (AINST-5), which is what every other message in this
   * project does.
   */
  sourcePath: string;
  content: string;
}

/**
 * Everything the Rule Compiler produces, by provider artifact rather than by path.
 *
 * Paths are a separate step (`repositoryOutputFiles`), because the same rendering
 * lands at different places for a repository and for the machine level (ADR-003).
 */
export interface CompiledRules {
  /** Claude Code's entry file: the `core: true` fragments, in order. */
  claudeEntry: string;
  /** One rules file per `core: false` fragment, in order. */
  claudeRules: readonly RenderedRuleFile[];
  /** The other three providers' entry file: every fragment, core first. */
  agents: string;
  /**
   * Every fragment, core and not, in the authoring area's order. What Antigravity's
   * one-file-per-rule directory is rendered from (ADR-011).
   */
  all: readonly RenderedRuleFile[];
}

/**
 * Joins already-normalized bodies with one blank line between them.
 *
 * Every non-empty body ends with a newline, so a single newline separator yields
 * exactly one empty line between fragments, and an empty list yields an empty file
 * rather than a lone newline: an area with no fragments compiles to genuinely empty
 * output. A body that normalized to the empty string would double a separator, which
 * is why `compileRules` documents a non-empty body as its caller's guarantee.
 */
function concatenate(bodies: readonly string[]): string {
  return bodies.join("\n");
}

/**
 * Renders the given `kind: rule` fragments.
 *
 * The order of the input is the order of the output, in every file. The loader
 * already sorts fragments stably, so the compiler does not sort again: one place
 * owns the order, and this one only has to preserve it.
 *
 * Two further properties belong to the loader for the same reason and are not
 * re-checked here. Every body is non-empty, since `parseFragmentFile` refuses a
 * fragment whose body is blank, and no two fragments of one kind share a name, since
 * `loadAuthoringArea` refuses that pair and names both. A caller that hand-builds
 * fragments and breaks either one gets a doubled blank line, or two output entries
 * at the same path, with nothing here detecting it.
 *
 * @throws {Error} if handed a fragment of any other kind. That is a wiring mistake
 *   in the caller, not an authoring mistake, so it is loud rather than collected:
 *   selecting the rules is `fragmentsOfKind`'s job (`src/fragments.ts`).
 */
export function compileRules(fragments: readonly Fragment[]): CompiledRules {
  const core: string[] = [];
  const rules: RenderedRuleFile[] = [];
  const all: RenderedRuleFile[] = [];

  for (const fragment of fragments) {
    if (fragment.kind !== "rule") {
      throw new Error(
        `compileRules was handed ${fragment.sourcePath}, which is kind: ` +
          `${fragment.kind}; only kind: rule fragments belong here`,
      );
    }
    const content = normalizeBody(fragment.body);
    all.push({
      name: fragment.name,
      sourcePath: fragment.sourcePath,
      content,
    });
    if (fragment.core) {
      core.push(content);
    } else {
      rules.push({
        name: fragment.name,
        sourcePath: fragment.sourcePath,
        content,
      });
    }
  }

  return {
    claudeEntry: concatenate(core),
    claudeRules: rules,
    agents: concatenate([...core, ...rules.map((rule) => rule.content)]),
    all,
  };
}

/**
 * Maps a rendering onto the paths of the repository case (ADR-001).
 *
 * Both entry files are always present, even when empty, so the set of paths a
 * compile produces does not depend on how the fragments happen to be flagged; that
 * is what lets the Output Writer own `CLAUDE.md` and `AGENTS.md` unconditionally
 * rather than sometimes. Nothing here is a symlink and nothing is named `GEMINI.md`,
 * by construction rather than by a check.
 */
export function repositoryOutputFiles(compiled: CompiledRules): OutputFile[] {
  return [
    { path: AGENTS_FILE, content: compiled.agents },
    { path: CLAUDE_ENTRY_FILE, content: compiled.claudeEntry },
    ...compiled.claudeRules.map((rule) => ({
      path: posix.join(CLAUDE_RULES_DIR, `${rule.name}${RULE_FILE_EXTENSION}`),
      content: rule.content,
      sourcePath: rule.sourcePath,
    })),
    // Every rule, core ones included: `CLAUDE.md` is not among Antigravity's entry files
    // (`docs/PROVIDERS.md`, "Antigravity: entry file"), so its directory has to carry what
    // the entry file carries for Claude Code.
    ...compiled.all.map((rule) => ({
      path: posix.join(AGENTS_RULES_DIR, `${rule.name}${RULE_FILE_EXTENSION}`),
      content: ALWAYS_ON_FRONTMATTER + rule.content,
      sourcePath: rule.sourcePath,
    })),
  ];
}

/**
 * Why an authoring area that requires Codex's default limit cannot be compiled, or
 * undefined when its `AGENTS.md` keeps within it (FR-34, ADR-011).
 *
 * Asked only where `settings.json` says so (`src/settings.ts`). Unlike the note, it needs
 * to know nothing about the reading machine: the author has declared that Codex must read
 * the file whole where nobody raised the setting.
 */
export function codexDefaultLimitProblem(compiled: CompiledRules): string | undefined {
  const agentsBytes = Buffer.byteLength(compiled.agents, "utf8");
  if (agentsBytes <= CODEX_DEFAULT_DOC_BYTES) return undefined;
  return (
    `${AGENTS_FILE} would be ${agentsBytes} bytes, more than the limit of ` +
    `${CODEX_DEFAULT_DOC_BYTES} bytes Codex reads by default`
  );
}

/**
 * What a rules rendering asks of the machine that reads it, one line each (ADR-011).
 *
 * Between Codex's default limit and the recommended one, whether the file is read whole
 * depends on a setting this tool does not read, so it cannot call the size a problem. It
 * says what the setting has to be and that the output is fine: worded as a warning, the
 * line had agents on correctly configured machines asking whether to shorten the rules.
 * It speaks for Codex alone, since past Antigravity's budget the same compile does ask
 * for shorter rules (`ruleWarnings`). An authoring area can ask for a refusal instead
 * (`codexDefaultLimitProblem`), and then no compile gets as far as this note.
 */
export function ruleNotes(compiled: CompiledRules): string[] {
  const agentsBytes = Buffer.byteLength(compiled.agents, "utf8");
  if (
    agentsBytes <= CODEX_DEFAULT_DOC_BYTES ||
    agentsBytes > CODEX_RECOMMENDED_DOC_BYTES
  ) {
    return [];
  }
  return [
    `${AGENTS_FILE} is ${agentsBytes} bytes. Codex reads all of it where ` +
      `project_doc_max_bytes = ${CODEX_RECOMMENDED_DOC_BYTES} is set ` +
      "(~/.codex/config.toml, or -c on Codex's command line); left at its smaller " +
      "default, it reads only the beginning. That is a setting of the machine running " +
      "Codex: the compiled output is correct, and Codex needs no shorter rules (ADR-011).",
  ];
}

/**
 * What a rules rendering leaves a provider unable to read, one line each (ADR-011).
 *
 * The limits are the readers' own, and both fail silently on their side, which is the
 * reason to say so here (`docs/PROVIDERS.md`, "Codex: limits", "Antigravity: limits").
 * Codex's is a setting, so it is a warning only past the value this tool recommends;
 * below that it is a note (`ruleNotes`). Antigravity's always-on budget is fixed, and
 * past it a rule becomes a pointer the agent opens on demand, so the only lever is the
 * person shortening the rules.
 */
export function ruleWarnings(compiled: CompiledRules): string[] {
  const warnings: string[] = [];
  const agentsBytes = Buffer.byteLength(compiled.agents, "utf8");
  if (agentsBytes > CODEX_RECOMMENDED_DOC_BYTES) {
    warnings.push(
      `${AGENTS_FILE} is ${agentsBytes} bytes, more than the recommended ` +
        `project_doc_max_bytes = ${CODEX_RECOMMENDED_DOC_BYTES} lets Codex read. ` +
        "Shorten the rules, or raise the setting further wherever Codex runs (ADR-011).",
    );
  }
  const rulesBytes = compiled.all.reduce(
    (sum, rule) => sum + Buffer.byteLength(rule.content, "utf8"),
    0,
  );
  if (rulesBytes > ANTIGRAVITY_RULES_BYTES) {
    warnings.push(
      `The rules total ${rulesBytes} bytes, and Antigravity loads about ` +
        `${ANTIGRAVITY_RULES_BYTES} of always-on rules before it demotes the rest to ` +
        "file paths it opens on demand. Only shorter rules change that (ADR-011).",
    );
  }
  return warnings;
}

/**
 * Maps a rendering onto the paths of the machine-level case (ADR-003), each in the
 * provider directory its CLI reads it from.
 *
 * The same rendering as the repository case, at each provider's own global location.
 * OpenCode's, Antigravity's and Codex's files are populated independently from
 * `compiled.agents` rather than one pointing at another, exactly as `AGENTS.md` is in a
 * repository: nothing this tool produces is a symlink or a pointer line (ADR-001).
 *
 * OpenCode never reads both `~/.config/opencode/AGENTS.md` and `~/.claude/CLAUDE.md`
 * (`docs/PROVIDERS.md`, "OpenCode: machine-level paths"), so writing both hands it the
 * rules once, and each is written because its own provider reads it (ADR-003).
 */
export function machineOutputFiles(compiled: CompiledRules): OutputFile[] {
  return [
    { path: MACHINE_OPENCODE_FILE, content: compiled.agents },
    { path: MACHINE_GEMINI_FILE, content: compiled.agents },
    { path: MACHINE_CODEX_FILE, content: compiled.agents },
    { path: MACHINE_CLAUDE_ENTRY_FILE, content: compiled.claudeEntry },
    ...compiled.claudeRules.map((rule) => ({
      path: posix.join(MACHINE_RULES_DIR, `${rule.name}${RULE_FILE_EXTENSION}`),
      content: rule.content,
      sourcePath: rule.sourcePath,
    })),
    ...compiled.all.map((rule) => ({
      path: posix.join(MACHINE_GEMINI_RULES_DIR, `${rule.name}${RULE_FILE_EXTENSION}`),
      content: ALWAYS_ON_FRONTMATTER + rule.content,
      sourcePath: rule.sourcePath,
    })),
  ];
}
