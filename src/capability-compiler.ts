import { posix } from "node:path";

import type { Fragment, FragmentResource } from "./fragments.ts";
import {
  MACHINE_AGENTS_DIR,
  MACHINE_CLAUDE_DIR,
  MACHINE_CODEX_DIR,
  MACHINE_GEMINI_CONFIG_DIR,
  MACHINE_OPENCODE_CONFIG_DIR,
} from "./global-locations.ts";
import {
  mergedEntries,
  PROVIDER_NAMES,
  scanBlock,
  type BlockDialect,
  type BlockProblem,
  type Provider,
  type ProviderBlock,
  type RawProviderBlock,
} from "./provider-blocks.ts";
import {
  normalizeBody,
  renderFrontmatter,
  renderTomlMultiline,
  renderTomlString,
  type FrontmatterField,
  type OutputFile,
} from "./rendering.ts";

/**
 * The Skill/Subagent/Command Compiler (`docs/ARCHITECTURE.md` §3, ADR-005): renders the
 * kinds a provider invokes rather than auto-loads: `kind: skill`, `kind: command` and
 * `kind: subagent`.
 *
 * The Rule Compiler renders one body per provider and differs only in where it lands.
 * This one differs in the file itself, because these artifacts carry frontmatter that a
 * provider reads: the name and description it shows at session start to decide whether
 * to invoke the fragment at all. The body is identical everywhere; the frontmatter and
 * the path are not.
 *
 * **Skills converge and Subagents do not**, which is AINST-11's finding and the reason
 * that spike blocked this ticket. `.agents/skills/` is read by Codex, Antigravity and
 * OpenCode, so one file serves three providers and Claude Code needs a second. For
 * Subagents each provider reads a directory of its own, and Codex none inside a
 * repository, so there is nothing for such a fragment to compile to there for Codex. That
 * is a statement about a repository and not about the CLI: Codex does read a personal
 * `~/.codex/agents/<name>.toml`, so the machine-level mapping writes one there, in TOML,
 * the one artifact that is not Markdown (AINST-23). The rows state both rather than a
 * check elsewhere enforcing them (`docs/PROVIDERS.md`, "Skills: convergence", "Subagents:
 * convergence", "Codex: machine-level paths").
 *
 * **A Command is a command file on two providers and a skill on the other two.** Claude
 * Code and OpenCode each keep Commands as a mechanism separate from Skills; Codex and
 * Antigravity fuse the two, a skill file auto-converting into their slash command
 * (`docs/PROVIDERS.md`, "Commands"). So a
 * command reaches them as the skill fragment of its name, or, where there is none, as a
 * stand-in skill this compiler writes from the command (ADR-005, as amended in AINST-26).
 * The one gap left is a skill whose content has drifted from the command's, which those
 * two providers invoke instead of the command; `commandFusionWarnings` says so.
 *
 * Like the Rule Compiler, this module renders and names; it never writes. The Output
 * Writer's idempotency and pruning guarantees are inherited by handing it ordinary
 * `OutputFile`s rather than reimplemented here (`src/output-writer.ts`).
 *
 * **A fragment's `tags` reach no artifact**, here or in the Rule Compiler, and that is
 * deliberate rather than an oversight. No provider in `docs/PROVIDERS.md` reads a `tags`
 * field, so emitting one would invent a frontmatter key nothing consumes, which is the
 * opposite of this tool's stance everywhere else. Tags organize fragments for the people
 * who write them, and nothing in this tool reads them. That is also why `tags` is
 * accepted rather than refused the way `core: true` is on these kinds: `core` has a
 * meaning this compiler could not honour, and `tags` has a meaning that is simply not
 * this compiler's (ADR-005).
 */

/*
 * **Provider blocks are the one place where two copies of a fragment differ** (ADR-009).
 * A block's lines are written verbatim into every file its provider reads, so a file read
 * by several providers carries all of their blocks and a file read by one carries only
 * that one's. That is why each mapping below is a table of rows naming their readers,
 * rather than a list of paths: the readers decide the content, not only the location.
 */

/*
 * The two mappings' vocabulary. None of it is needed outside this module: `src/target.ts`
 * derives the directories a machine target may write into from the rows, and the tests
 * assert the paths as literals on purpose, so a constant quietly changing fails a test
 * rather than moving it.
 *
 * The repository mapping's vocabulary. Every path below was established by running the
 * CLI rather than by reading vendor documentation; the evidence is in `docs/PROVIDERS.md`,
 * under each provider's section for the kind.
 */

/**
 * Read by Codex, Antigravity and OpenCode: the one convergence Skills do have
 * (`docs/PROVIDERS.md`, "Skills: convergence").
 */
const AGENTS_SKILLS_DIR = ".agents/skills";

/**
 * Claude Code's own skills directory, since it reads no `.agents/` path ("Skills:
 * convergence").
 */
const CLAUDE_SKILLS_DIR = ".claude/skills";

/**
 * A skill is a directory holding this file, on every provider that reads one. Exported for
 * the loader, onboarding and the Package Reader, which each look for it in a skill.
 */
export const SKILL_FILE = "SKILL.md";

/** Claude Code's subagents. */
const CLAUDE_AGENTS_DIR = ".claude/agents";

/** Antigravity's subagents, read by no other provider ("Subagents: convergence"). */
const AGENTS_AGENTS_DIR = ".agents/agents";

/** Antigravity names a subagent by its directory and reads this file inside it. */
const AGENT_FILE = "agent.md";

/** OpenCode's subagents, a directory no other provider reads. */
const OPENCODE_AGENTS_DIR = ".opencode/agents";

/** Claude Code's commands, invoked as `/name`. */
const CLAUDE_COMMANDS_DIR = ".claude/commands";

/**
 * OpenCode's, which keeps Commands a mechanism apart from Skills the way Claude Code
 * does.
 *
 * There is no third row, and the absence is the whole of FR-11: Codex and Antigravity
 * have no command file to write, because a skill file already is their slash command.
 */
const OPENCODE_COMMANDS_DIR = ".opencode/commands";

/*
 * The machine-level mapping's vocabulary (ADR-003), every path relative to a home
 * directory and starting with the provider directory it lies in (`src/global-locations.ts`).
 *
 * **Every path here was established by running the CLI against a fixture at that exact
 * path** (`docs/PROVIDERS.md`, "Machine-level paths"), which was not true while AINST-12
 * built this mapping on vendor documentation. No row it wrote turned out wrong; running
 * the CLIs added Antigravity's and Codex's subagent rows (AINST-19, AINST-23) and
 * OpenCode's command row (AINST-25), and moved Antigravity's two rows (AINST-53).
 */

/**
 * Claude Code's own global skills directory.
 *
 * OpenCode reads it too, beside the directory below, and lists a skill written to both
 * once, keeping one of the two copies (`docs/PROVIDERS.md`, "OpenCode: skills"). Which one
 * is a property of its version and nothing to build on, so whatever is meant for OpenCode
 * goes into both copies, and the duplicate is harmless only while the two copies agree.
 */
const MACHINE_CLAUDE_SKILLS_DIR = posix.join(MACHINE_CLAUDE_DIR, "skills");

/**
 * Codex's user-level skills, which OpenCode also reads (`docs/PROVIDERS.md`, "Codex:
 * machine-level paths", "OpenCode: machine-level paths").
 *
 * Codex reads `~/.codex/skills/` as well. Nothing is written there: this path already
 * reaches it, and a second copy would only duplicate a skill inside one provider.
 */
export const MACHINE_AGENTS_SKILLS_DIR = posix.join(MACHINE_AGENTS_DIR, "skills");

/**
 * Antigravity's global skills, outside its plugin architecture.
 *
 * Written under `~/.gemini/config/`, where agy keeps its global customizations and where
 * the rules directory beside this one lives, since AINST-53 moved the skills there from
 * `~/.gemini/antigravity-cli/skills/` (`docs/PROVIDERS.md`, "Antigravity: machine-level
 * paths"). The prefix stops at `skills`, as the rules one stops at `rules`, since
 * `~/.gemini/config/` also holds Antigravity's own configuration and credentials.
 */
export const MACHINE_GEMINI_SKILLS_DIR = posix.join(MACHINE_GEMINI_CONFIG_DIR, "skills");

/** Claude Code's own global subagents directory. */
const MACHINE_CLAUDE_AGENTS_DIR = posix.join(MACHINE_CLAUDE_DIR, "agents");

/** OpenCode's global subagents. */
export const MACHINE_OPENCODE_AGENTS_DIR = posix.join(MACHINE_OPENCODE_CONFIG_DIR, "agents");

/**
 * Antigravity's global subagents, and the row AINST-19 added.
 *
 * It was left out because vendor documentation named only the `agents/` directory inside
 * a plugin bundle, and a bundle has a name this tool would have had to invent. That was
 * the gap rather than the finding: running agy found a global subagents directory beside
 * its skills, outside any bundle (`docs/PROVIDERS.md`, "Antigravity: machine-level
 * paths"), so there is a global path to write after all. Note that it mirrors the project
 * mapping's directory shape (`<name>/agent.md`), not the flat file the other two use.
 *
 * Written to `~/.gemini/config/agents/` since AINST-53, for the reason given on the skills
 * directory above.
 */
export const MACHINE_GEMINI_AGENTS_DIR = posix.join(MACHINE_GEMINI_CONFIG_DIR, "agents");

/** Claude Code's own global commands directory. */
const MACHINE_CLAUDE_COMMANDS_DIR = posix.join(MACHINE_CLAUDE_DIR, "commands");

/**
 * OpenCode's global commands, the row AINST-25 added.
 *
 * Absent until then, because neither the spelling nor the existence of such a directory
 * was written down anywhere this repository could cite; running OpenCode found it
 * (`docs/PROVIDERS.md`, "OpenCode: machine-level paths"). The plural matches the project
 * path this tool already writes. The prefix stops at `commands` rather than at
 * `~/.config/opencode`, which also holds OpenCode's `AGENTS.md`.
 */
const MACHINE_OPENCODE_COMMANDS_DIR = posix.join(MACHINE_OPENCODE_CONFIG_DIR, "commands");

/**
 * Codex's personal subagents, and the one TOML artifact this tool writes (AINST-23).
 *
 * Codex reads a subagent file here and none in a repository (`docs/PROVIDERS.md`, "Codex:
 * machine-level paths"), which is why this row exists in the machine mapping alone. The
 * prefix stops at `agents` rather than at `~/.codex`, which also holds Codex's
 * configuration and its credentials.
 */
export const MACHINE_CODEX_AGENTS_DIR = posix.join(MACHINE_CODEX_DIR, "agents");

const MARKDOWN_EXTENSION = ".md";

/** The kinds this compiler renders, which are the kinds a provider invokes. */
export type CapabilityKind = "skill" | "command" | "subagent";

/**
 * The file shapes a capability artifact comes in.
 *
 * A shape is what differs between two artifacts of one fragment apart from their path:
 * which fields the tool writes, and so which a provider block may not override (ADR-009),
 * the language a block for it is written in, and the file's extension.
 */
type ArtifactShape =
  | "skill"
  | "command-skill"
  | "command"
  | "named-subagent"
  | "opencode-subagent"
  | "codex-subagent";

interface ShapeTraits {
  dialect: BlockDialect;
  /** The top-level keys the tool writes, or reserves, in a file of this shape. */
  reserved: readonly string[];
  extension: string;
}

/**
 * `name` is reserved in every shape, including the two that do not write one. A fragment's
 * name is its file's base name (ADR-005), and a block stating another would be a second
 * source for it with no rule deciding which wins; the provider reads the name from the
 * file name in those two shapes, so a `name:` in a block would be exactly that.
 */
const SHAPES: Readonly<Record<ArtifactShape, ShapeTraits>> = {
  skill: { dialect: "yaml", reserved: ["name", "description"], extension: MARKDOWN_EXTENSION },
  "command-skill": {
    dialect: "yaml",
    reserved: ["name", "description", "disable-model-invocation"],
    extension: MARKDOWN_EXTENSION,
  },
  command: { dialect: "yaml", reserved: ["name", "description"], extension: MARKDOWN_EXTENSION },
  "named-subagent": {
    dialect: "yaml",
    reserved: ["name", "description"],
    extension: MARKDOWN_EXTENSION,
  },
  "opencode-subagent": {
    dialect: "yaml",
    reserved: ["name", "description", "mode"],
    extension: MARKDOWN_EXTENSION,
  },
  "codex-subagent": {
    dialect: "toml",
    reserved: ["name", "description", "developer_instructions"],
    extension: ".toml",
  },
};

/**
 * One artifact a fragment of some kind becomes, under one mapping.
 *
 * **The mappings are tables of these rows, and everything else is derived from them**:
 * the paths a compile writes, the directories `init` reports, which provider blocks go
 * into which file, which keys a block may not touch, which blocks can meet in one file,
 * and which blocks reach nothing under a given target. Before ADR-009 the paths and the
 * directories were two lists kept in step by hand; the blocks would have made that five.
 */
interface ArtifactRow {
  kind: CapabilityKind;
  /** Relative to a repository's root, or for the machine named by its provider directory. */
  directory: string;
  /**
   * Set when a fragment becomes a directory holding this file (`<name>/SKILL.md`), and
   * absent when it becomes a file named after it (`<name>.md`).
   */
  file?: string;
  shape: ArtifactShape;
  /**
   * Every provider that reads this file, which is also whose blocks it carries. More than
   * one only for skills: OpenCode reads both copies and lists one of them
   * (`docs/PROVIDERS.md`, "OpenCode: skills"), so it is a reader of both.
   */
  readers: readonly Provider[];
  /**
   * Set on the rows that give a command to the providers without a command file of
   * their own, Codex and Antigravity, as a skill (ADR-005, as amended in AINST-26). Such a
   * row is written only when no skill fragment has the command's name, since that skill
   * already is their command, and it carries no provider blocks: a block on a command is
   * written in a command file's terms, and the loader already sends a block meant for
   * those two providers to the skill.
   */
  standIn?: true;
}

/** The line that keeps a command's stand-in skill invoked by name only. */
const COMMAND_SKILL_FLAG = "disable-model-invocation: true";

/** The rows a provider block can land in: every row except a command's stand-in skill. */
function carriesBlocks(row: ArtifactRow): boolean {
  return row.standIn !== true;
}

/**
 * The repository mapping.
 *
 * A fragment's files are kept together rather than grouped by provider, so a compile's
 * report reads as one fragment at a time, and the rows are in the order those files are
 * written.
 *
 * Two providers are absent from the Subagent rows, and both absences are the mapping's
 * own statement rather than something checked elsewhere. Codex reads no subagent file
 * inside a repository (`docs/PROVIDERS.md`, "Codex: subagents"), so there is no path to
 * leave out. And no third Skill copy is written at
 * `.opencode/skills/`, because `.agents/skills/` already reaches OpenCode.
 *
 * The Command rows have two absences of their own, and they are not the same kind of
 * absence as the Subagent one above. Codex and Antigravity get no command file because it
 * would duplicate the skill file they already invoke as one (FR-11), where Codex gets no
 * subagent file because there is no mechanism to write one for. A fragment reaching a
 * provider by another route, against a fragment reaching it by none: which is why only
 * the first has a warning attached to it (`commandFusionWarnings`).
 *
 * OpenCode does read both of the Skill paths this does write, which is a duplication the
 * mapping cannot avoid: `.agents/skills/` is what Codex and Antigravity read, and
 * `.claude/skills/` is the only one Claude Code reads, so any mapping satisfying those
 * two hands OpenCode two copies of every skill. It costs nothing while the copies agree:
 * OpenCode lists the skill once, keeping one of the two copies (`docs/PROVIDERS.md`,
 * "OpenCode: skills"). Which one is a property of its version and nothing to rely on,
 * which is why OpenCode is a reader of both rows, and why an `opencode:` block goes into
 * both.
 */
const REPOSITORY_ROWS: readonly ArtifactRow[] = [
  {
    kind: "skill",
    directory: AGENTS_SKILLS_DIR,
    file: SKILL_FILE,
    shape: "skill",
    readers: ["codex", "antigravity", "opencode"],
  },
  {
    kind: "skill",
    directory: CLAUDE_SKILLS_DIR,
    file: SKILL_FILE,
    shape: "skill",
    readers: ["claude", "opencode"],
  },
  { kind: "command", directory: CLAUDE_COMMANDS_DIR, shape: "command", readers: ["claude"] },
  {
    kind: "command",
    directory: OPENCODE_COMMANDS_DIR,
    shape: "command",
    readers: ["opencode"],
  },
  {
    kind: "command",
    directory: AGENTS_SKILLS_DIR,
    file: SKILL_FILE,
    shape: "command-skill",
    readers: ["codex", "antigravity", "opencode"],
    standIn: true,
  },
  {
    kind: "subagent",
    directory: CLAUDE_AGENTS_DIR,
    shape: "named-subagent",
    readers: ["claude"],
  },
  {
    kind: "subagent",
    directory: AGENTS_AGENTS_DIR,
    file: AGENT_FILE,
    shape: "named-subagent",
    readers: ["antigravity"],
  },
  {
    kind: "subagent",
    directory: OPENCODE_AGENTS_DIR,
    shape: "opencode-subagent",
    readers: ["opencode"],
  },
];

/**
 * The machine-level mapping (ADR-003), each row in the provider directory its CLI reads.
 *
 * The same shapes as the repository case, at each provider's own global location, each of
 * them run against a fixture at that exact path (`docs/PROVIDERS.md`, "Machine-level
 * paths").
 *
 * **The Skill rows are three, and their readers are not the repository's.**
 * `~/.agents/skills/` reaches Codex and OpenCode but not Antigravity, which reads only its
 * own global directory, so the one convergence Skills have shrinks by a provider here
 * ("Machine-level paths: convergence").
 *
 * The Command rows are the repository's two, at each provider's global directory. Until
 * AINST-25 there was one, because OpenCode's global commands directory had never been
 * run; the constant says how it was.
 *
 * No provider is absent from the Subagent rows, where three used to be: each reads a
 * global directory of its own, Antigravity's included, and none reads another's, so no
 * row serves two, the same split AINST-11 found at project level.
 *
 * **Codex has a Subagent row here and none in a repository**, since it reads a personal
 * subagent file and no project one ("Codex: machine-level paths"), so the same fragment
 * reaches Codex under this mapping only. The file is TOML, the one artifact that is not
 * Markdown, which AINST-19 left as a decision and AINST-23 took: a fragment reaches every
 * provider with a verified file mechanism for its kind, in whatever shape that mechanism
 * takes (ADR-005, as amended).
 */
const MACHINE_ROWS: readonly ArtifactRow[] = [
  {
    kind: "skill",
    directory: MACHINE_CLAUDE_SKILLS_DIR,
    file: SKILL_FILE,
    shape: "skill",
    readers: ["claude", "opencode"],
  },
  {
    kind: "skill",
    directory: MACHINE_AGENTS_SKILLS_DIR,
    file: SKILL_FILE,
    shape: "skill",
    readers: ["codex", "opencode"],
  },
  {
    kind: "skill",
    directory: MACHINE_GEMINI_SKILLS_DIR,
    file: SKILL_FILE,
    shape: "skill",
    readers: ["antigravity"],
  },
  {
    kind: "command",
    directory: MACHINE_CLAUDE_COMMANDS_DIR,
    shape: "command",
    readers: ["claude"],
  },
  {
    kind: "command",
    directory: MACHINE_OPENCODE_COMMANDS_DIR,
    shape: "command",
    readers: ["opencode"],
  },
  {
    kind: "command",
    directory: MACHINE_AGENTS_SKILLS_DIR,
    file: SKILL_FILE,
    shape: "command-skill",
    readers: ["codex", "opencode"],
    standIn: true,
  },
  {
    kind: "command",
    directory: MACHINE_GEMINI_SKILLS_DIR,
    file: SKILL_FILE,
    shape: "command-skill",
    readers: ["antigravity"],
    standIn: true,
  },
  {
    kind: "subagent",
    directory: MACHINE_CLAUDE_AGENTS_DIR,
    shape: "named-subagent",
    readers: ["claude"],
  },
  {
    kind: "subagent",
    directory: MACHINE_GEMINI_AGENTS_DIR,
    file: AGENT_FILE,
    shape: "named-subagent",
    readers: ["antigravity"],
  },
  {
    kind: "subagent",
    directory: MACHINE_OPENCODE_AGENTS_DIR,
    shape: "opencode-subagent",
    readers: ["opencode"],
  },
  {
    kind: "subagent",
    directory: MACHINE_CODEX_AGENTS_DIR,
    shape: "codex-subagent",
    readers: ["codex"],
  },
];

/** Which of the two mappings a compile uses; `src/target.ts` decides it per target. */
export type CapabilityMapping = "repository" | "machine";

function rowsOf(mapping: CapabilityMapping): readonly ArtifactRow[] {
  return mapping === "machine" ? MACHINE_ROWS : REPOSITORY_ROWS;
}

/** Both mappings, for the questions whose answer must not depend on the target. */
const ALL_ROWS: readonly ArtifactRow[] = [...REPOSITORY_ROWS, ...MACHINE_ROWS];

function directoriesOf(rows: readonly ArtifactRow[]): readonly string[] {
  return [...new Set(rows.map((row) => row.directory))];
}

/**
 * Every directory a capability artifact lands in, per mapping.
 *
 * Derived from the rows rather than listed again, so a path cannot be added to a mapping
 * and missed here. `init` is the caller: those directories may already hold hand-written
 * skills, commands or subagents, which it neither migrates nor claims, and saying so at
 * onboarding time is better than letting the first compile be where that is discovered
 * (`src/init.ts`).
 */
export function repositoryCapabilityDirectories(): readonly string[] {
  return directoriesOf(REPOSITORY_ROWS);
}

/** The same, for the machine-level mapping (ADR-003). */
export function machineCapabilityDirectories(): readonly string[] {
  return directoriesOf(MACHINE_ROWS);
}

/**
 * The directories a machine-level skill becomes a copy in, one per Skill row.
 *
 * The Package Reader places a package skill in exactly these (ADR-013), so a package
 * skill lands wherever an own skill does, and a row added or moved here moves both.
 */
export function machineSkillDirectories(): readonly string[] {
  return directoriesOf(MACHINE_ROWS.filter((row) => row.kind === "skill"));
}

/** One `kind: skill`, `kind: command` or `kind: subagent` fragment, ready to be rendered. */
export interface CompiledCapability {
  kind: CapabilityKind;
  /** The fragment's name, which every provider takes from the file or directory name. */
  name: string;
  /** Where the fragment was authored, relative to the authoring area. */
  sourcePath: string;
  /**
   * What a provider shows to decide whether to invoke the fragment. Always present on a
   * skill and a subagent, where the loader requires it; optional on a command (ADR-005).
   */
  description?: string;
  /** The body as every artifact of this fragment carries it, byte for byte. */
  body: string;
  /** The provider blocks, whose entries go into the files their provider reads (ADR-009). */
  blocks: readonly ProviderBlock[];
  /** A skill's resource files, copied beside every `SKILL.md` it becomes (ADR-010). */
  resources: readonly FragmentResource[];
}

/** Everything this compiler produces, by kind rather than by path. */
export interface CompiledCapabilities {
  skills: readonly CompiledCapability[];
  commands: readonly CompiledCapability[];
  subagents: readonly CompiledCapability[];
}

/**
 * The fragments this compiler renders, one list per kind.
 *
 * Named rather than positional, because three lists of one type in a row is exactly the
 * call site a caller gets wrong, and `requireKind` below would then report a wiring
 * mistake the argument list had invited.
 */
export interface CapabilityFragments {
  skills: readonly Fragment[];
  commands: readonly Fragment[];
  subagents: readonly Fragment[];
}

/**
 * The description a provider shows to decide whether to invoke this fragment.
 *
 * The loader requires one on the two kinds this is called for, so it is always there
 * (`src/frontmatter.ts`). The throw is for a caller that hand-built a fragment and
 * skipped the loader, which is a wiring mistake rather than an authoring one and so is
 * loud rather than collected, the same stance `compileRules` takes on a wrong kind.
 */
function describe(fragment: Fragment): string {
  if (fragment.description === undefined) {
    throw new Error(
      `${fragment.sourcePath} is kind: ${fragment.kind} and carries no ` +
        "description, which the loader refuses; nothing can be rendered from it",
    );
  }
  return fragment.description;
}

function requireKind(fragment: Fragment, kind: CapabilityKind): void {
  if (fragment.kind !== kind) {
    throw new Error(
      `compileCapabilities was handed ${fragment.sourcePath} as a ${kind}, and it ` +
        `is kind: ${fragment.kind}`,
    );
  }
}

function compileOne(fragment: Fragment, kind: CapabilityKind): CompiledCapability {
  requireKind(fragment, kind);
  const description = kind === "command" ? fragment.description : describe(fragment);
  return {
    kind,
    name: fragment.name,
    sourcePath: fragment.sourcePath,
    ...(description === undefined ? {} : { description }),
    body: normalizeBody(fragment.body),
    blocks: fragment.blocks,
    resources: fragment.resources,
  };
}

/**
 * Prepares the given `kind: skill`, `kind: command` and `kind: subagent` fragments for
 * the mappings, which render one file per row.
 *
 * The order of each input is the order of the corresponding output, which the loader
 * already fixed; nothing here sorts again (`compileRules` says the same and for the
 * same reason).
 *
 * @throws {Error} if a fragment is of the wrong kind, or is a skill or a subagent
 *   carrying no description. Both are wiring mistakes in the caller: selecting fragments
 *   is `fragmentsOfKind`'s job and requiring a description is the loader's. A command
 *   without one is neither, the field being optional on that kind alone (ADR-005).
 */
export function compileCapabilities({
  skills,
  commands,
  subagents,
}: CapabilityFragments): CompiledCapabilities {
  return {
    skills: skills.map((fragment) => compileOne(fragment, "skill")),
    commands: commands.map((fragment) => compileOne(fragment, "command")),
    subagents: subagents.map((fragment) => compileOne(fragment, "subagent")),
  };
}

/**
 * The fields the tool itself writes into a file of this shape, in order.
 *
 * Each one copies the probe fixture that was verified rather than a tidier shape:
 * `experiments/probe/.agents/skills/` for a skill, `experiments/probe-subagent-*` for
 * the two Markdown subagent shapes. Codex's TOML shape is rendered separately
 * (`renderCodexSubagent`).
 *
 * - A skill and Claude Code's and Antigravity's subagent carry `name` and `description`.
 *   The two subagent files are byte-identical but for the blocks; only the path differs.
 * - OpenCode's subagent carries `description` and `mode: subagent`, deliberately without
 *   a `name`: OpenCode takes the agent's name from the file name (`docs/PROVIDERS.md`,
 *   "OpenCode: subagents"). A field it does not read is a field this tool has no reason to
 *   invent.
 * - A command carries a `description` only where the fragment authored one, and never a
 *   `name`: both providers take a command's name from its file name. The description is
 *   written where it exists rather than dropped because Claude Code shows it in the
 *   command list it injects at session start ("Claude Code: commands").
 */
function modelledFields(
  shape: ArtifactShape,
  capability: CompiledCapability,
): FrontmatterField[] {
  const description = capability.description;
  switch (shape) {
    case "skill":
    case "named-subagent":
      return [
        { key: "name", value: capability.name },
        { key: "description", value: description ?? "" },
      ];
    case "opencode-subagent":
      return [
        { key: "description", value: description ?? "" },
        { key: "mode", value: "subagent" },
      ];
    case "command":
      return description === undefined ? [] : [{ key: "description", value: description }];
    case "command-skill":
      // `disable-model-invocation: true` follows as a verbatim line (`renderArtifact`),
      // since a rendered field is a string and the provider reads a boolean.
      return [
        { key: "name", value: capability.name },
        { key: "description", value: description ?? "" },
      ];
    case "codex-subagent":
      throw new Error("Codex's subagent file is TOML and has no YAML frontmatter");
  }
}

/**
 * Codex's subagent definition: the three keys it requires, then the `codex:` block's
 * entries (ADR-009), which are TOML as well.
 *
 * `developer_instructions` is written before the block rather than after it because a
 * block may open a table, and every key after a table header belongs to that table.
 */
function renderCodexSubagent(
  capability: CompiledCapability,
  entries: readonly string[],
): string {
  return [
    `name = ${renderTomlString(capability.name)}`,
    `description = ${renderTomlString(capability.description ?? "")}`,
    `developer_instructions = ${renderTomlMultiline(capability.body)}`,
    ...entries,
  ].join("\n") + "\n";
}

/**
 * The whole file for one row: the fields the tool writes, then the blocks of every
 * provider that reads this file, then the body.
 *
 * A command that authored no description and carries no block is its body and nothing
 * else, which both command readers take just as well; that is the one file with no
 * frontmatter at all.
 */
function renderArtifact(row: ArtifactRow, capability: CompiledCapability): string {
  const entries = carriesBlocks(row)
    ? mergedEntries(capability.blocks, row.readers)
    : // A command's stand-in skill: `disable-model-invocation` keeps it a command where
      // the provider honours it, Antigravity listing the skill for invocation by name
      // only (`docs/PROVIDERS.md`, "Skills: frontmatter beyond name and description").
      [COMMAND_SKILL_FLAG];
  if (row.shape === "codex-subagent") return renderCodexSubagent(capability, entries);
  const fields = modelledFields(row.shape, capability);
  if (fields.length === 0 && entries.length === 0) return capability.body;
  return renderFrontmatter(fields, entries) + capability.body;
}

function artifactPath(row: ArtifactRow, name: string): string {
  return row.file === undefined
    ? posix.join(row.directory, `${name}${SHAPES[row.shape].extension}`)
    : posix.join(row.directory, name, row.file);
}

function capabilityFiles(
  rows: readonly ArtifactRow[],
  compiled: CompiledCapabilities,
): OutputFile[] {
  const files: OutputFile[] = [];
  // Matched on the exact name, the way Codex and Antigravity fuse a skill into a command:
  // a skill named `Deploy` becomes `/Deploy`, which is not the `/deploy` a command wanted.
  const skillNames = new Set(compiled.skills.map((skill) => skill.name));
  for (const capability of [
    ...compiled.skills,
    ...compiled.commands,
    ...compiled.subagents,
  ]) {
    for (const row of rows) {
      if (row.kind !== capability.kind) continue;
      if (row.standIn === true && skillNames.has(capability.name)) continue;
      files.push({
        path: artifactPath(row, capability.name),
        content: renderArtifact(row, capability),
        sourcePath: capability.sourcePath,
      });
      // A skill's resources go beside every copy of it, for every provider, which is
      // the redundancy ADR-010 accepts so each of them sees the same skill. Only a row
      // that makes the fragment a directory has anywhere to put them, and the loader
      // allows resources on skills alone, whose rows all do.
      if (row.file === undefined) continue;
      for (const resource of capability.resources) {
        files.push({
          path: posix.join(row.directory, capability.name, resource.path),
          content: resource.content,
          executable: resource.executable,
          sourcePath: capability.sourcePath,
        });
      }
    }
  }
  return files;
}

/** Maps a rendering onto the paths of the repository case. */
export function repositoryCapabilityFiles(
  compiled: CompiledCapabilities,
): OutputFile[] {
  return capabilityFiles(REPOSITORY_ROWS, compiled);
}

/** Maps a rendering onto the paths of the machine-level case (ADR-003). */
export function machineCapabilityFiles(compiled: CompiledCapabilities): OutputFile[] {
  return capabilityFiles(MACHINE_ROWS, compiled);
}

/** A fragment's blocks split into entries, and whatever could not be used as written. */
export interface BlockResolution {
  blocks: ProviderBlock[];
  problems: BlockProblem[];
}

/**
 * Turns a fragment's raw blocks into entries, and refuses what cannot be written.
 *
 * Every question here is answered from both mappings at once, because a fragment is
 * authored once and must load the same way whichever target it is compiled for; what
 * depends on the target is only reported, as a warning, at compile time
 * (`unreachedBlockWarnings`). Four refusals (ADR-009):
 *
 * - **A block for a provider that has no artifact of this kind under either mapping.**
 *   It could never reach anything. On a command, Codex and Antigravity are the case, and
 *   the message says where their block belongs instead.
 * - **A block whose lines cannot be split into entries**, in the language of the file it
 *   lands in (`scanBlock`).
 * - **A key the tool writes itself in a file that block reaches**: a block cannot state a
 *   second name or description, or turn an OpenCode subagent into a primary agent.
 * - **The same key written differently by two providers whose blocks meet in one file**
 *   under either mapping. The file can hold only one of them.
 */
export function resolveBlocks(
  kind: CapabilityKind,
  raw: readonly RawProviderBlock[],
): BlockResolution {
  const blocks: ProviderBlock[] = [];
  const problems: BlockProblem[] = [];

  for (const block of raw) {
    const rows = ALL_ROWS.filter(
      (row) =>
        carriesBlocks(row) && row.kind === kind && row.readers.includes(block.provider),
    );
    const provider = PROVIDER_NAMES[block.provider];

    if (rows.length === 0) {
      problems.push({
        line: block.line,
        message:
          kind === "command"
            ? `${provider} has no command file of its own, because a skill file is its ` +
              `slash command (FR-11), so a ${block.provider}: block on a command reaches ` +
              "nothing. Put it on the kind: skill fragment of the same name."
            : `${provider} reads no ${kind} file under either mapping, so a ` +
              `${block.provider}: block on a kind: ${kind} fragment reaches nothing.`,
      });
      continue;
    }

    const shapes = [...new Set(rows.map((row) => row.shape))];
    const dialect = SHAPES[shapes[0] ?? "skill"].dialect;
    const scanned = scanBlock(block, dialect);
    if ("problem" in scanned) {
      problems.push({
        line: scanned.problem.line,
        message: `in the ${block.provider}: block, ${scanned.problem.message}`,
      });
      continue;
    }

    const reserved = new Set(shapes.flatMap((shape) => SHAPES[shape].reserved));
    const usable = scanned.entries.filter((entry) => {
      if (!reserved.has(entry.root)) return true;
      problems.push({
        line: entry.line,
        message:
          entry.root === "name"
            ? `the ${block.provider}: block sets name, which this tool takes from the ` +
              "fragment's file name and nowhere else (ADR-005). Rename the file instead."
            : `the ${block.provider}: block sets ${entry.root}, which this tool writes ` +
              `into ${provider}'s file itself, so the block cannot override it.`,
      });
      return false;
    });

    blocks.push({
      provider: block.provider,
      line: block.line,
      dialect,
      entries: usable,
    });
  }

  // Which blocks meet is a property of the rows, so every pair of providers reading one
  // file under either mapping is checked, and each disagreement is reported once.
  const reported = new Set<string>();
  for (const row of ALL_ROWS) {
    if (row.kind !== kind || !carriesBlocks(row)) continue;
    const meeting = blocks.filter((block) => row.readers.includes(block.provider));
    for (const [index, first] of meeting.entries()) {
      for (const second of meeting.slice(index + 1)) {
        for (const entry of first.entries) {
          const other = second.entries.find((candidate) => candidate.key === entry.key);
          if (other === undefined || other.text === entry.text) continue;
          const id = `${first.provider} ${second.provider} ${entry.key}`;
          if (reported.has(id)) continue;
          reported.add(id);
          problems.push({
            line: other.line,
            message:
              `the ${first.provider}: and ${second.provider}: blocks both set ` +
              `${entry.key}, differently, and ${PROVIDER_NAMES[first.provider]} and ` +
              `${PROVIDER_NAMES[second.provider]} read one file for this ${kind} ` +
              `(${row.directory}), which can hold only one of them. Write it the same ` +
              "way in both, or in one block only.",
          });
        }
      }
    }
  }

  problems.sort((a, b) => a.line - b.line);
  return { blocks, problems };
}

/**
 * Provider blocks that reach nothing under this mapping, one line each.
 *
 * A block the loader accepted reaches some artifact under one of the two mappings, but
 * not always under the one being compiled: a `codex:` block on a subagent is written only
 * where Codex reads a subagent file at all. That is authored content reaching nothing,
 * which is exactly what a warning is (`commandFusionWarnings`): every file is still
 * written, and the run does not fail. It cannot be a load-time refusal, because the same
 * fragment would be right under the other mapping.
 */
export function unreachedBlockWarnings(
  mapping: CapabilityMapping,
  fragments: readonly Fragment[],
): string[] {
  const rows = rowsOf(mapping);
  const warnings: string[] = [];

  for (const fragment of fragments) {
    for (const block of fragment.blocks) {
      const reached = rows.some(
        (row) =>
          carriesBlocks(row) &&
          row.kind === fragment.kind &&
          row.readers.includes(block.provider),
      );
      if (reached) continue;
      const elsewhere = mapping === "machine" ? "a repository" : "--machine";
      warnings.push(
        `In ${fragment.sourcePath}, the ${block.provider}: block reaches nothing under ` +
          `this target, since ${PROVIDER_NAMES[block.provider]} receives no kind: ` +
          `${fragment.kind} file here. It is written when compiled for ${elsewhere}.`,
      );
    }
  }
  return warnings;
}

/**
 * Where a command's own wording does not reach Codex and Antigravity, one line per case.
 *
 * Those two have no command mechanism of their own: a skill file auto-converts into their
 * slash command. A command with no skill of its name therefore becomes a skill of its own
 * for them (ADR-005, as amended in AINST-26), and needs no warning. A command with a skill
 * of its name gets no second artifact (FR-11), so what those two invoke is the skill, and
 * a skill that says something else is invisible on disk. The output is complete, every
 * file a provider reads is written; what is reported is content that exists and is
 * unreachable, which is why it is a warning and never stops a compile (`src/compile.ts`).
 *
 * Neither message names the providers that do get the command: that is the mappings'
 * business, and since AINST-25 both give it to Claude Code and OpenCode anyway. What the
 * warning is about is which two providers are left out, and that holds under both.
 *
 * **A skill of that name whose content differs** is the case, and it is a bad one because
 * it looks handled: the
 * command exists, the skill exists, and what Codex and Antigravity invoke is the skill's
 * wording rather than the command's. The description counts as content here, not only the
 * body. It is the other half of what those two providers see, and a command's own is
 * optional (ADR-005), so one that was authored and then diverged goes the same way the
 * body does. A command that authored none diverges from nothing: the skill's description
 * is simply the only one, which is the intended shape rather than a gap.
 *
 * Matched on the exact name, the way the fusion itself is: a skill named `Deploy` becomes
 * `/Deploy` and not the `/deploy` a command fragment of that name wanted, so a pair that
 * differs in case is no pair, and the command gets a skill of its own.
 *
 * Bodies are compared as `normalizeBody` leaves them, since that is what reaches the two
 * artifacts; a fragment whose body differs only in the blank lines around it compiles to
 * the same file and is not drift.
 */
export function commandFusionWarnings(
  skills: readonly Fragment[],
  commands: readonly Fragment[],
): string[] {
  const skillsByName = new Map(skills.map((skill) => [skill.name, skill]));
  const warnings: string[] = [];

  for (const command of commands) {
    const skill = skillsByName.get(command.name);
    // No skill of that name is no longer a gap: the command becomes one of its own for
    // those two providers (ADR-005, as amended in AINST-26).
    if (skill === undefined) continue;

    const differing: string[] = [];
    if (normalizeBody(command.body) !== normalizeBody(skill.body)) {
      differing.push("bodies");
    }
    if (
      command.description !== undefined &&
      command.description !== skill.description
    ) {
      differing.push("descriptions");
    }
    if (differing.length === 0) continue;

    warnings.push(
      `${command.sourcePath} and ${skill.sourcePath} are a command and a skill both ` +
        `named "${command.name}", and their ${differing.join(" and ")} differ. Codex ` +
        "and Antigravity invoke the skill as the command, so the command's own wording " +
        "reaches neither of them. Make the two agree, or rename one of them.",
    );
  }

  return warnings;
}
