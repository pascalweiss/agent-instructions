import {
  commandFusionWarnings,
  compileCapabilities,
} from "./capability-compiler.ts";
import {
  AUTHORING_AREA,
  describeProblems,
  fragmentsOfKind,
  loadAuthoringArea,
  type AuthoringArea,
  type Fragment,
  type FragmentKind,
} from "./fragments.ts";
import {
  PackageProblemsError,
  packageSkillFiles,
  readPackages,
  repositoryPackagesProblem,
} from "./package-reader.ts";
import type { OutputFile } from "./rendering.ts";
import {
  codexDefaultLimitProblem,
  compileRules,
  ruleNotes,
  ruleWarnings,
} from "./rule-compiler.ts";
import { readSettings, SETTINGS_FILE } from "./settings.ts";
import {
  blockWarningsFor,
  capabilityFilesFor,
  outputFilesFor,
  type Target,
} from "./target.ts";

/**
 * The pipeline, up to but not including the write: Fragment Loader, then Rule
 * Compiler, the Skill/Subagent/Command Compiler and at the machine level the Package
 * Reader, then the target's own path mapping (`docs/ARCHITECTURE.md` §3, §4).
 *
 * Kept out of `src/cli.ts` because more than one caller needs exactly this half of the
 * run. `--check` compiles a target and reports the difference without touching it
 * (`src/check.ts`), and the machine-level mode sends the same rendering to a different
 * set of paths (ADR-003). Both need the loading and the rendering and neither wants the
 * CLI's reporting.
 *
 * Synchronous throughout, like every stage it calls (see the note in `src/cli.ts`).
 */

/**
 * Raised when the authoring area holds fragments that could not be loaded.
 *
 * The loader collects problems rather than throwing, so that one malformed file does
 * not hide the others (AINST-3). A compile still refuses the whole run: a fragment
 * that failed to load produces no output file, so writing the valid remainder would
 * prune that fragment's previously generated file as stale, and a typo in one
 * frontmatter block would silently delete the committed rules file it belongs to.
 * Nothing is written until every fragment loads, which is the same stance the loader
 * takes on a collision.
 */
export class AuthoringProblemsError extends Error {
  constructor(area: AuthoringArea) {
    super(
      `${area.problems.length} fragment(s) in ${area.root} could not be ` +
        `loaded, so nothing was compiled:\n${describeProblems(area)}`,
    );
    this.name = "AuthoringProblemsError";
  }
}

/**
 * Raised when the rendering breaks a limit the authoring area's settings require (FR-34).
 *
 * Refused before the write rather than reported after it, so an output the author has
 * ruled out never lands in the working tree, and a check says the same as the compile.
 */
export class RequiredLimitError extends Error {
  constructor(root: string, problem: string) {
    super(
      `${problem}, and ${AUTHORING_AREA}/${SETTINGS_FILE} in ${root} requires it to stay ` +
        "within that limit, so nothing was compiled. Shorten the rules, or remove the " +
        "setting if Codex reads this file only where project_doc_max_bytes is raised " +
        "(ADR-011).",
    );
    this.name = "RequiredLimitError";
  }
}

/** What a compile of a target renders, before anything reaches disk. */
export interface CompiledTarget {
  /**
   * Every output file, in a stable order, named relative to a repository's root, or for
   * a machine target by the provider directory it lies in (`src/target.ts`), so one
   * manifest records every path a run produces and nothing this tool writes is outside
   * what it can later prune.
   */
  files: readonly OutputFile[];
  /**
   * The fragments no compiler handles yet, in the area's own order.
   *
   * Recognized and left alone rather than rejected (AINST-3). Carried out of here so
   * the CLI can say that such a fragment was read and produced nothing, which is
   * otherwise indistinguishable from the tool having missed the file.
   */
  setAside: readonly Fragment[];
  /**
   * Content that compiled and that some provider still cannot reach, one line each.
   *
   * A warning never fails a run and never withholds a file: every artifact a provider
   * reads is written either way, and what is reported is a gap no output file could
   * show: rules larger than a provider reads (`ruleWarnings`), a command that differs
   * from its skill (`commandFusionWarnings`), or a provider block that reaches nothing
   * under the target it was compiled for (`unreachedBlockWarnings`). That is the difference from a
   * `FragmentProblem`, which is a fragment that produced nothing and stops the compile
   * outright.
   */
  warnings: readonly string[];
  /**
   * What the output needs from the machine that reads it, one line each (`ruleNotes`).
   *
   * Apart from `warnings` because nothing in the target is wrong: whether anything has to
   * be done depends on a configuration this tool does not read (ADR-011).
   */
  notes: readonly string[];
}

/**
 * The kinds a compile produces output for, which is every kind that is not set aside.
 *
 * One list rather than a condition repeated per stage: `compileTarget` selects the
 * fragments from it and the CLI phrases its set-aside message from it (`src/cli.ts`),
 * so a kind cannot be compiled without being reported as compiled, and the message
 * cannot go stale as kinds are added.
 *
 * Every kind is on it since AINST-13, so nothing is set aside any more and the CLI's
 * message about it is dead code until a fifth kind exists. It is the same list under both
 * mappings, though not the same number of files: the machine-level target has three
 * skill copies where a repository has two, and a Codex subagent file a repository lacks
 * (`src/capability-compiler.ts`).
 */
export const COMPILED_KINDS: readonly FragmentKind[] = [
  "rule",
  "skill",
  "command",
  "subagent",
];

/**
 * Loads the authoring area at the target's root and renders its output.
 *
 * Touches nothing: writing is `writeOutput`'s job (`src/output-writer.ts`).
 *
 * Loading and rendering are identical for a repository and for the machine level, which
 * is ADR-003's decision made literal: the machine source is an ordinary git repository,
 * so it holds an ordinary authoring area and produces an ordinary rendering, and only
 * where that rendering lands differs. The machine target has one input more, the
 * packages its source declares, read by a component only it has (ADR-013); a repository
 * holding a declaration is refused rather than compiled without it (FR-32).
 *
 * @throws {MissingAuthoringAreaError} if the target has no authoring area at all.
 * @throws {AuthoringProblemsError} if any fragment in it failed to load.
 * @throws {SettingsProblemError} if the area's settings cannot be used.
 * @throws {RequiredLimitError} if `AGENTS.md` exceeds a limit those settings require.
 * @throws {PackageProblemsError} if the package declaration, a package or a package
 *   skill cannot be used, or a repository holds a declaration.
 */
export function compileTarget(target: Target): CompiledTarget {
  const area = loadAuthoringArea(target.root);
  if (area.problems.length > 0) {
    throw new AuthoringProblemsError(area);
  }
  if (target.scope === "repository") {
    const problem = repositoryPackagesProblem(target.root);
    if (problem !== undefined) throw new PackageProblemsError(problem);
  }

  const settings = readSettings(target.root);

  const skills = fragmentsOfKind(area, "skill");
  const commands = fragmentsOfKind(area, "command");
  const subagents = fragmentsOfKind(area, "subagent");
  const capabilities = compileCapabilities({ skills, commands, subagents });

  const rules = compileRules(fragmentsOfKind(area, "rule"));
  if (settings.requireCodexDefaultLimit) {
    const problem = codexDefaultLimitProblem(rules);
    if (problem !== undefined) throw new RequiredLimitError(target.root, problem);
  }

  // After the loader, whose fragment names every package skill is checked against.
  const packages =
    target.scope === "machine" ? readPackages(target, [...skills, ...commands]) : [];

  return {
    files: [
      ...outputFilesFor(target, rules),
      ...capabilityFilesFor(target, capabilities),
      ...packageSkillFiles(packages),
    ],
    setAside: area.fragments.filter(
      (fragment) => !COMPILED_KINDS.includes(fragment.kind),
    ),
    notes: ruleNotes(rules),
    warnings: [
      ...ruleWarnings(rules),
      ...commandFusionWarnings(skills, commands),
      ...blockWarningsFor(target, [...skills, ...commands, ...subagents]),
    ],
  };
}
