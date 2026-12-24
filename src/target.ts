import {
  machineCapabilityDirectories,
  machineCapabilityFiles,
  repositoryCapabilityDirectories,
  repositoryCapabilityFiles,
  unreachedBlockWarnings,
  type CompiledCapabilities,
} from "./capability-compiler.ts";
import type { Fragment } from "./fragments.ts";
import type { MachineLocations, ResolvedDirectory } from "./machine-locations.ts";
import { absolute } from "./presence.ts";
import type { OutputFile } from "./rendering.ts";
import {
  AGENTS_RULES_DIR,
  machineOutputFiles,
  MACHINE_CLAUDE_ENTRY_FILE,
  MACHINE_GEMINI_RULES_DIR,
  MACHINE_GLOBAL_RULES_FILES,
  MACHINE_RULES_DIR,
  repositoryOutputFiles,
  type CompiledRules,
} from "./rule-compiler.ts";

/**
 * What the pipeline is pointed at: a source holding an authoring area, and which of the
 * two output-path mappings applies to it (ADR-003).
 *
 * Until the machine-level target existed, every stage took a bare `targetRoot: string`
 * and the mapping was the repository one by construction. ADR-003 decided that the
 * machine-level instructions reuse the exact same compiler with their paths reconfigured,
 * so the one thing that differs between the two cases had to become something a caller
 * passes rather than something each stage assumes.
 *
 * Deliberately two named scopes rather than a mapping supplied by the caller. There are
 * exactly two, both are this tool's own decisions rather than a user's configuration
 * (NFR-2: no configuration file beyond the fragments), and a closed set is what lets the
 * Output Writer know the full list of output paths a target may ever write, its manifest
 * aside.
 *
 * **The two scopes name their paths differently.** A repository's are relative to its
 * root, which holds both the authoring area and every output. A machine target's root
 * holds the authoring area and nothing else, and every path it writes is relative to a
 * home directory, `.claude/rules/git.md` or `.codex/AGENTS.md`, whose first segments name
 * a provider directory that is resolved per run (`src/global-locations.ts`,
 * `src/machine-locations.ts`). `locate` is the one place either kind becomes a path on
 * disk.
 */

/** Which mapping a target uses. */
export type TargetScope = "repository" | "machine";

/** A repository's working tree, which holds its authoring area and every output (ADR-001). */
export interface RepositoryTarget {
  readonly scope: "repository";
  /** The working tree the authoring area, the manifest and the output all live in. */
  readonly root: string;
}

/** The machine-level source, and where this run finds the directories it writes (ADR-003). */
export interface MachineTarget {
  readonly scope: "machine";
  /**
   * The machine source: a repository of its own holding the authoring area, outside
   * every directory a compile writes, so nothing is generated inside it.
   */
  readonly root: string;
  readonly locations: MachineLocations;
}

export type Target = RepositoryTarget | MachineTarget;

/** A repository's working tree, the ordinary case (ADR-001). */
export function repositoryTarget(root: string): RepositoryTarget {
  return { root, scope: "repository" };
}

/** The machine-level source, with the directories this run resolved (ADR-003, FR-9). */
export function machineTarget(
  root: string,
  locations: MachineLocations,
): MachineTarget {
  return { root, scope: "machine", locations };
}

/**
 * The provider directory a machine-level path lies in, and the rest of the path below it,
 * or undefined for a path in none of them.
 */
export function providerOf(
  target: MachineTarget,
  path: string,
): { directory: ResolvedDirectory; rest: string } | undefined {
  for (const provider of target.locations.providers) {
    const prefix = provider.spec.defaultPath;
    if (path === prefix) return { directory: provider, rest: "" };
    if (path.startsWith(`${prefix}/`)) {
      return { directory: provider, rest: path.slice(prefix.length + 1) };
    }
  }
  return undefined;
}

/**
 * The absolute path of an output path of this target.
 *
 * A repository's path is relative to its root. A machine target's lies in one of the
 * provider directories this run resolved, and one that lies in none is a wiring mistake
 * in a caller rather than anything a user did, so it is loud.
 */
export function locate(target: Target, path: string): string {
  if (target.scope === "repository") return absolute(target.root, path);
  const found = providerOf(target, path);
  if (found === undefined) {
    throw new Error(`${path} lies in no provider directory, so it has no place on this machine`);
  }
  return found.rest === ""
    ? found.directory.path
    : absolute(found.directory.path, found.rest);
}

/**
 * How an output path is named in a message: as written for a repository, where it is
 * relative to the tree somebody is looking at, and resolved for a machine target, whose
 * `.codex/AGENTS.md` is how this tool records the file rather than where a person finds it
 * once a variable has moved the directory.
 */
export function displayPath(target: Target, path: string): string {
  return target.scope === "repository" ? path : locate(target, path);
}

/**
 * The single files this target may write that are not inside its root.
 *
 * The repository case has none, which is FR-14's ordinary half: everything lands in the
 * working tree that was named. The machine case writes nothing inside its root at all, and
 * its single files are Claude Code's entry file and the global rules files of OpenCode,
 * Antigravity and Codex, which is FR-14's documented exception. The one file either scope
 * writes beside its output is its manifest, which is not an output and so not listed here:
 * the Output Writer places it itself (`manifestOf`, `src/output-writer.ts`).
 *
 * That is a statement about what a compile may own, not about what onboarding claims:
 * `init` reads Claude Code's entry file and claims it like every file it migrates, and
 * claims the other three only while they hold nothing (`src/onboarding-shape.ts`). It also
 * refuses three further entry files Antigravity reads, and never claims those, since no
 * compile writes them; that list is onboarding's own (`UNWRITTEN_MACHINE_ENTRY_FILES`).
 */
export function externalOutputPaths(target: Target): readonly string[] {
  return target.scope === "machine"
    ? [MACHINE_CLAUDE_ENTRY_FILE, ...MACHINE_GLOBAL_RULES_FILES]
    : [];
}

/**
 * The directories outside its root this target may write inside.
 *
 * Skills and subagents are one artifact per fragment, so their machine-level
 * destinations cannot be a list of literal file names the way the rules files above
 * are (AINST-12), and neither can a rules directory holding one file per rule. This is the
 * resulting widening of `externalOutputPaths`'s guarantee, and it is stated here rather
 * than left to be inferred: what a corrupted or hand-edited manifest can reach is "one of
 * those files, or something under one of these directories" (`src/output-writer.ts`).
 * They are the machine mapping's own capability directories, derived from its rows rather
 * than listed a second time, so a row cannot be added there and forgotten here, plus the
 * two rules directories, Claude Code's and Antigravity's (ADR-011).
 *
 * Each prefix is therefore as narrow as the provider's own convention allows, and that is
 * decided where the row is. Codex's user-level skills sit at `~/.agents/skills` and the
 * prefix stops there rather than at `~/.agents`; its subagents at `~/.codex/agents`
 * rather than at `~/.codex`, which holds its configuration and its credentials; Claude
 * Code's at `~/.claude/rules`, `~/.claude/skills`, `~/.claude/commands` and
 * `~/.claude/agents` rather than at `~/.claude`, which holds its settings and its session
 * data; Antigravity's skills, subagents and rules at `~/.gemini/config/skills`,
 * `~/.gemini/config/agents` and `~/.gemini/config/rules`, three prefixes rather than the
 * one `~/.gemini/config` that would have covered them all and also holds its
 * configuration and its credentials, and none at `~/.gemini`, which also holds its
 * `GEMINI.md`; OpenCode's subagents and commands at `~/.config/opencode/agents` and
 * `~/.config/opencode/commands` rather than at `~/.config/opencode`, which also holds its
 * `AGENTS.md`. A run can prune a compiled skill and can never reach an entry file or a
 * configuration file through a prefix.
 */
export function externalOutputAreas(target: Target): readonly string[] {
  return target.scope === "machine"
    ? [...machineCapabilityDirectories(), MACHINE_RULES_DIR, MACHINE_GEMINI_RULES_DIR]
    : [];
}

/** Maps a rule rendering onto this target's own paths. */
export function outputFilesFor(
  target: Target,
  compiled: CompiledRules,
): OutputFile[] {
  return target.scope === "machine"
    ? machineOutputFiles(compiled)
    : repositoryOutputFiles(compiled);
}

/** Maps a skill, command and subagent rendering onto this target's own paths. */
export function capabilityFilesFor(
  target: Target,
  compiled: CompiledCapabilities,
): OutputFile[] {
  return target.scope === "machine"
    ? machineCapabilityFiles(compiled)
    : repositoryCapabilityFiles(compiled);
}

/**
 * Where this target's compiled skills, commands and subagents live, and Antigravity's
 * rules directory, which is the one rules destination that is a directory of one file
 * per rule outside Claude Code's (`src/init.ts`, ADR-011).
 */
export function capabilityDirectoriesFor(target: Target): readonly string[] {
  return target.scope === "machine"
    ? [...machineCapabilityDirectories(), MACHINE_GEMINI_RULES_DIR]
    : [...repositoryCapabilityDirectories(), AGENTS_RULES_DIR];
}

/** The provider blocks this target's mapping gives no file to (ADR-009). */
export function blockWarningsFor(
  target: Target,
  fragments: readonly Fragment[],
): string[] {
  return unreachedBlockWarnings(target.scope, fragments);
}
