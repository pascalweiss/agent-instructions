import { lstatSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";

import { resolveBlocks, SKILL_FILE } from "./capability-compiler.ts";
import {
  parseFragmentFile,
  type FragmentKind,
} from "./frontmatter.ts";
import {
  absolute,
  filesBelow,
  readCopy,
  sortedEntries,
  type CopiedFile,
} from "./presence.ts";
import type { ProviderBlock } from "./provider-blocks.ts";

export {
  DEFAULT_CORE,
  DEFAULT_KIND,
  FRAGMENT_KINDS,
  type FragmentKind,
} from "./frontmatter.ts";

/** The authoring area's directory name, at the target's root (ADR-007). */
export const AUTHORING_AREA = ".agent-instructions";

/**
 * Tracking state the Output Writer keeps (ADR-007), not authored content, so the
 * loader skips it by name rather than by extension.
 */
export const MANIFEST_FILE = "manifest.json";

/**
 * The extension of every fragment file. Onboarding migrates exactly the rules files that
 * carry it, since the name each becomes is what is left without it (`src/rule-migration.ts`).
 */
export const FRAGMENT_EXTENSION = ".md";

export interface Fragment {
  /**
   * Path relative to the authoring area, always with forward slashes, for example
   * `rules/git.md`. This is what every message names, so an author can find the file
   * without knowing where the repository was checked out.
   */
  sourcePath: string;
  /** Absolute path on disk, for a caller that needs to read the file again. */
  absolutePath: string;
  /**
   * The file's base name without its extension.
   *
   * Subdirectories under the authoring area are organization only, so they do not
   * reach the name: `rules/git.md` and `git.md` both compile to `.claude/rules/git.md`
   * (AINST-4). Two fragments of the same kind arriving at the same name is exactly the
   * collision `loadAuthoringArea` refuses.
   */
  name: string;
  kind: FragmentKind;
  core: boolean;
  /**
   * What a provider shows to decide whether to invoke this fragment.
   *
   * Always present on a `kind: skill` or `kind: subagent` fragment, since the loader
   * refuses one without it, and always absent on a `kind: rule` fragment, since the
   * loader refuses one with it. Only `kind: command` leaves it genuinely optional.
   */
  description?: string;
  tags: readonly string[];
  /**
   * Frontmatter meant for one provider only, split into entries and validated against
   * both mappings (ADR-009). Always empty on a `kind: rule` fragment, which the parser
   * refuses a block on.
   */
  blocks: readonly ProviderBlock[];
  /**
   * The files of the fragment's resource directory, the directory beside it with the
   * same base name (ADR-010), each with its path below that directory. Only a skill has
   * any: the loader refuses a resource directory beside any other kind.
   */
  resources: readonly FragmentResource[];
  /** Everything below the frontmatter, verbatim. */
  body: string;
}

/** One file of a skill's resource directory, copied unchanged into every skill copy. */
export interface FragmentResource extends CopiedFile {
  /** Below the resource directory, with forward slashes, for example `scripts/run.sh`. */
  path: string;
}

/**
 * One fragment that could not be loaded, named so the author can fix it.
 *
 * A problem never ends the load: the remaining fragments still come back, which is
 * what keeps one malformed file from hiding every other error in the same run.
 */
export interface FragmentProblem {
  /** The fragment this problem is about; both paths, for a collision. */
  sourcePaths: readonly string[];
  message: string;
}

export interface AuthoringArea {
  /** Absolute path of the authoring area that was read. */
  root: string;
  /** Every fragment that loaded, of every kind, in a stable order. */
  fragments: readonly Fragment[];
  /** Every fragment that did not. Empty means the area is wholly valid. */
  problems: readonly FragmentProblem[];
}

/**
 * Raised when the target has no authoring area at all.
 *
 * Distinct from an empty one, which loads successfully. The two need different
 * answers: an empty area compiles to empty output, while a missing one is a
 * repository that was never onboarded, and AINST-7 turns this into a message naming
 * `init` rather than letting a bare ENOENT reach the user.
 */
export class MissingAuthoringAreaError extends Error {
  readonly expectedPath: string;

  constructor(expectedPath: string) {
    super(`no authoring area at ${expectedPath}`);
    this.name = "MissingAuthoringAreaError";
    this.expectedPath = expectedPath;
  }
}

/**
 * Every `.md` file under the authoring area, as paths relative to it.
 *
 * Sorted at each level, so the order a caller sees is the same on every run and on
 * every filesystem. AINST-4 depends on that: fragment order decides the order of
 * `AGENTS.md`'s body, which has to be stable or every compile produces a diff.
 */
function collectFragmentPaths(root: string, prefix: string): string[] {
  const entries = sortedEntries(join(root, prefix));

  // A directory named after a fragment beside it is that fragment's resource directory
  // (ADR-010), never organisation, so nothing inside it is loaded as a fragment. The
  // pairing is by name alone, which is known before any file is parsed.
  const fragmentNames = new Set(
    entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(FRAGMENT_EXTENSION))
      .map((entry) => entry.name.slice(0, -FRAGMENT_EXTENSION.length)),
  );

  const found: string[] = [];
  for (const entry of entries) {
    const relative = prefix === "" ? entry.name : posix.join(prefix, entry.name);

    if (entry.isDirectory()) {
      if (fragmentNames.has(entry.name)) continue;
      found.push(...collectFragmentPaths(root, relative));
      continue;
    }
    if (!entry.isFile()) continue;

    // The manifest is skipped at the top level only: a fragment an author happens to
    // name `manifest.json` in a subdirectory is not the tracking file, and would not
    // be an `.md` fragment either way.
    if (relative === MANIFEST_FILE) continue;
    if (!entry.name.endsWith(FRAGMENT_EXTENSION)) continue;

    found.push(relative);
  }
  return found;
}

/**
 * Every file below a resource directory, or the reason it cannot be used (ADR-010).
 *
 * Read with the walk every copied skill shares (`filesBelow`), which refuses a symlink
 * anywhere below, since what it points at is another tree. A top-level `SKILL.md` is
 * refused because the compiler writes that file from the fragment itself.
 */
function collectResources(
  directory: string,
): { resources: FragmentResource[] } | { problem: string } {
  const walked = filesBelow(directory);
  if ("symlink" in walked) {
    return {
      problem: `${walked.symlink} in its resource directory is a symlink, which is refused`,
    };
  }
  if (walked.files.includes(SKILL_FILE)) {
    return {
      problem:
        `its resource directory holds a ${SKILL_FILE}, which the compiler writes from ` +
        "the fragment itself. Move that content into the fragment.",
    };
  }
  const backslashed = backslashedPath(walked.files);
  if (backslashed !== undefined) {
    return {
      problem:
        `${backslashed} in its resource directory has a backslash in its path, which is a ` +
        "path separator in an output path this tool writes. Rename it.",
    };
  }
  return {
    resources: walked.files.map((path) => ({
      path,
      ...readCopy(join(directory, ...path.split("/"))),
    })),
  };
}

/**
 * The resource directory beside a fragment file: its path, `"symlink"` when a link sits
 * where it would be, or undefined when there is none. A linked one is refused like a
 * link inside one, rather than silently read or silently skipped.
 */
function resourceDirectory(absolutePath: string): string | "symlink" | undefined {
  const candidate = absolutePath.slice(0, -FRAGMENT_EXTENSION.length);
  try {
    const stats = lstatSync(candidate);
    if (stats.isSymbolicLink()) return "symlink";
    return stats.isDirectory() ? candidate : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A fragment's name: its file's base name without the extension (ADR-005). Exported for
 * onboarding, which names each fragment it migrates the same way (`src/rule-migration.ts`).
 */
export function fragmentName(sourcePath: string): string {
  const base = sourcePath.slice(sourcePath.lastIndexOf("/") + 1);
  return base.slice(0, -FRAGMENT_EXTENSION.length);
}

/**
 * Why this name cannot become an output path, or undefined when it can.
 *
 * A fragment's name is its file's base name (ADR-001) and every compiler builds a path
 * out of it, so a name that cannot be a path segment is caught once, here, rather than
 * by each compiler that happens to notice.
 *
 * Not a claim to cover every name a filesystem somewhere would object to: a length limit
 * depends on the whole path and belongs to the `fs` error it produces, and a name that is
 * merely a bad idea (`.hidden`, which not every provider discovers: `docs/PROVIDERS.md`,
 * "Skills: convergence") is the author's business.
 * These are the names that would otherwise reach the Output Writer's own path check,
 * which raises a wiring error aimed at a caller with a bug rather than an authoring
 * problem aimed at whoever wrote the file, and which ends the run instead of being
 * collected alongside its neighbours.
 *
 * The empty name is AINST-15's case: a file called exactly `.md` passes the extension
 * filter and leaves nothing to name the fragment with, and would compile to
 * `.claude/rules/.md`, a dot-file no provider loads.
 *
 * `.` and `..` are AINST-12's, and they are worse, because the Skill and Subagent
 * compilers are the first to put a name in a *directory* position
 * (`.agents/skills/<name>/SKILL.md`). Path joining normalizes those two away before any
 * guard sees them, so `...md` compiled to `.agents/SKILL.md`: written outside the
 * skills directory entirely, claimed in the manifest, and so pruned from there later.
 * The Output Writer's own `..` check cannot catch it, since the segment is gone by the
 * time it is handed the path. Refusing the name is what closes it for every compiler at
 * once, the one that exists and the one AINST-13 adds.
 *
 * The Package Reader asks the same of a package skill's directory name, which becomes
 * the same path segment (ADR-013). Only the backslash can arise there: a directory entry
 * is never empty, `.` or `..`.
 */
export function unusableName(name: string): string | undefined {
  if (name === "") {
    return (
      `has nothing before its ${FRAGMENT_EXTENSION} extension, so there is no ` +
      "name to compile it under. Rename it."
    );
  }
  if (name === "." || name === "..") {
    // The two consequences differ, so the message does. `..` climbs out of the
    // directory the fragment belongs in; `.` stays inside it but resolves away, so the
    // file lands where the directory itself should have been.
    return (
      `is named "${name}", which a path join resolves away rather than treating as a ` +
      `name, so it would compile to ${name === ".." ? "a file outside the directory " +
      "it belongs in" : "the directory it belongs in rather than to a file inside it"}. ` +
      "Rename it."
    );
  }
  // Legal in a POSIX file name and never legal in one of this tool's paths, which are
  // POSIX-joined throughout and checked for exactly this character before a write.
  if (name.includes("\\")) {
    return (
      `is named "${name}", and a backslash is a path separator in an output path ` +
      "this tool writes, so the name cannot be used as it is. Rename it."
    );
  }
  return undefined;
}

/**
 * The first of these paths below a copied directory that cannot become an output path,
 * or undefined when every one can.
 *
 * `unusableName`'s backslash, for the files a compile copies rather than names: a skill's
 * resources (ADR-010) and a package skill's files (ADR-013). Every segment of such a path
 * reaches an output path, and the Output Writer refuses a backslash there as a wiring
 * error that names no source, so the file is refused here, where its source is known.
 */
export function backslashedPath(paths: readonly string[]): string | undefined {
  return paths.find((path) => path.includes("\\"));
}

/**
 * What distinguishes a group of names that collide without being identical.
 *
 * Two axes, and a pair can differ on either or both. Worth naming rather than saying
 * "case or normalization" every time, because the two look completely different to an
 * author: one is visible in the file name, and the other is two spellings of a character
 * that render identically and that a text editor may have chosen without being asked.
 */
export function differenceBetween(names: readonly string[]): string {
  const folded = new Set(names.map((name) => name.normalize("NFC")));
  if (folded.size === 1) return "Unicode normalization";

  const lowered = new Set(names.map((name) => name.toLowerCase()));
  return lowered.size === 1 ? "case" : "case and Unicode normalization";
}

/**
 * A name as the filesystem may see it: folded for case and for Unicode normalization.
 *
 * The output paths are what actually have to differ, and a filesystem may hold two names
 * as one file. macOS does both: `deploy` and `Deploy` are one file on it, and so are the
 * NFC and NFD spellings of `café`. Every comparison of two names that become paths in one
 * directory goes through here, so the answer does not depend on where the tool runs: the
 * loader's, onboarding's (`sameRulesFile`) and the Package Reader's (ADR-013).
 */
export function foldedName(name: string): string {
  return name.normalize("NFC").toLowerCase();
}

/**
 * Rejects fragments that would collide on the output path AINST-4 derives.
 *
 * Keyed on kind and name together, not on the name alone: a `kind: command` fragment
 * and a `kind: skill` fragment sharing a name is not a collision but the intended
 * shape for Codex and Antigravity, where one skill file already serves as the command
 * (FR-11, AINST-13). Every fragment in a colliding group is dropped, so a later stage
 * can never pick one of them arbitrarily.
 */
function partitionCollisions(fragments: readonly Fragment[]): {
  kept: Fragment[];
  problems: FragmentProblem[];
} {
  const groups = new Map<string, Fragment[]>();
  for (const fragment of fragments) {
    // A space is an unambiguous separator here even though a fragment name may
    // contain one: `kind` comes from a closed set of words that never do, so the
    // first space is always the boundary.
    //
    // Folded (`foldedName`). Left unfolded, two names a filesystem holds as one file both
    // load, both are recorded in the manifest, and each run overwrites the other's file,
    // so the compile is never idempotent again (FR-5) and `--check` reports drift no
    // compile can resolve (ADR-004), with nothing reported. Folded, the pair is refused
    // the way any other collision is: the alternative is a tool whose answer depends on
    // where the repository happens to be checked out.
    const key = `${fragment.kind} ${foldedName(fragment.name)}`;
    const group = groups.get(key);
    if (group === undefined) {
      groups.set(key, [fragment]);
    } else {
      group.push(fragment);
    }
  }

  const kept: Fragment[] = [];
  const problems: FragmentProblem[] = [];

  for (const group of groups.values()) {
    const first = group[0];
    if (first === undefined) continue;

    if (group.length === 1) {
      kept.push(first);
      continue;
    }

    const paths = group.map((fragment) => fragment.sourcePath);
    const names = [...new Set(group.map((fragment) => fragment.name))];
    // Two messages, because the two cases need different advice. Identical names are a
    // duplicate; names differing only in case are a pair that reads as distinct and is
    // not, which is worth saying outright rather than leaving the author to spot it.
    problems.push({
      sourcePaths: paths,
      message:
        names.length === 1
          ? `${paths.join(" and ")} are both kind: ${first.kind} named ` +
            `"${first.name}", so nothing downstream can tell them apart. ` +
            "Rename one of them."
          : `${paths.join(" and ")} are both kind: ${first.kind} and their names ` +
            `(${names.map((name) => `"${name}"`).join(", ")}) differ only in ` +
            `${differenceBetween(names)}, so they compile to one file on a filesystem ` +
            "that folds that difference and to two elsewhere. Rename one of them.",
    });
  }

  // The grouping above reorders by first appearance per key, which is already the
  // scan order, but sorting again states the guarantee rather than relying on Map
  // iteration order to keep holding it.
  kept.sort((a, b) => (a.sourcePath < b.sourcePath ? -1 : 1));
  problems.sort((a, b) =>
    (a.sourcePaths[0] ?? "") < (b.sourcePaths[0] ?? "") ? -1 : 1,
  );

  return { kept, problems };
}

/**
 * Reads and validates the authoring area of the target at `targetRoot`.
 *
 * Returns every fragment of every kind. Selecting the ones a given compiler handles
 * is `fragmentsOfKind`'s job: a `kind: skill` fragment is recognized here and simply
 * not selected by the Rule Compiler, which is what "set aside, not rejected" meant while
 * the other three kinds were still being built (AINST-10). Since AINST-13 every kind has
 * a compiler, and the capability kinds' provider blocks are resolved here too (ADR-009).
 *
 * Synchronous, like the rest of the pipeline (see the note in `src/cli.ts`).
 *
 * @throws {MissingAuthoringAreaError} if the target has no authoring area.
 */
export function loadAuthoringArea(targetRoot: string): AuthoringArea {
  const root = join(targetRoot, AUTHORING_AREA);

  let paths: string[];
  try {
    paths = collectFragmentPaths(root, "");
  } catch (error) {
    if (
      error instanceof Error &&
      (error as NodeJS.ErrnoException).code === "ENOENT"
    ) {
      throw new MissingAuthoringAreaError(root);
    }
    throw error;
  }

  const parsed: Fragment[] = [];
  const problems: FragmentProblem[] = [];

  for (const sourcePath of paths) {
    const absolutePath = absolute(root, sourcePath);

    const name = fragmentName(sourcePath);
    const nameProblem = unusableName(name);
    if (nameProblem !== undefined) {
      problems.push({ sourcePaths: [sourcePath], message: `${sourcePath} ${nameProblem}` });
      continue;
    }

    try {
      const { frontmatter, body } = parseFragmentFile(
        readFileSync(absolutePath, "utf8"),
      );

      // Whether a block can be used depends on where it lands, which is the mappings'
      // knowledge (`src/capability-compiler.ts`). Every problem in it is reported, not
      // only the first, since each names a different line to fix.
      let blocks: readonly ProviderBlock[] = [];
      if (frontmatter.kind !== "rule") {
        const resolution = resolveBlocks(frontmatter.kind, frontmatter.blocks);
        if (resolution.problems.length > 0) {
          for (const problem of resolution.problems) {
            problems.push({
              sourcePaths: [sourcePath],
              message: `${sourcePath}, line ${problem.line}: ${problem.message}`,
            });
          }
          continue;
        }
        blocks = resolution.blocks;
      }

      const resourceDir = resourceDirectory(absolutePath);
      let resources: FragmentResource[] = [];
      if (resourceDir !== undefined) {
        if (frontmatter.kind !== "skill") {
          problems.push({
            sourcePaths: [sourcePath],
            message:
              `${sourcePath} is kind: ${frontmatter.kind} and has a resource directory ` +
              `beside it (${sourcePath.slice(0, -FRAGMENT_EXTENSION.length)}/), which only ` +
              "a skill can have (ADR-010). Rename the directory, or make the fragment a skill.",
          });
          continue;
        }
        if (resourceDir === "symlink") {
          problems.push({
            sourcePaths: [sourcePath],
            message:
              `${sourcePath}'s resource directory is a symlink, which is refused: what it ` +
              "points at is another tree (ADR-010).",
          });
          continue;
        }
        const collected = collectResources(resourceDir);
        if ("problem" in collected) {
          problems.push({
            sourcePaths: [sourcePath],
            message: `${sourcePath}: ${collected.problem}`,
          });
          continue;
        }
        resources = collected.resources;
      }

      parsed.push({
        sourcePath,
        absolutePath,
        name,
        kind: frontmatter.kind,
        core: frontmatter.core,
        ...(frontmatter.description === undefined
          ? {}
          : { description: frontmatter.description }),
        tags: frontmatter.tags,
        blocks,
        resources,
        body,
      });
    } catch (error) {
      problems.push({
        sourcePaths: [sourcePath],
        message: `${sourcePath}, ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }

  const collisions = partitionCollisions(parsed);
  const undescribed = undescribedCommands(collisions.kept);

  return {
    root,
    fragments: collisions.kept.filter((fragment) => !undescribed.has(fragment)),
    problems: [
      ...problems,
      ...collisions.problems,
      ...[...undescribed].map((fragment) => ({
        sourcePaths: [fragment.sourcePath],
        message:
          `${fragment.sourcePath} is kind: command with no description, and no kind: ` +
          `skill fragment is named "${fragment.name}". Codex and Antigravity then get it ` +
          "as a skill of its own, which needs a description to be found (ADR-005, as " +
          "amended in AINST-26). Add one, or add a skill of that name.",
      })),
    ],
  };
}

/**
 * The command fragments that would become a skill for Codex and Antigravity and have no
 * description to give it.
 *
 * A command's description is optional as long as a skill of its name exists, because
 * that skill is what those two providers invoke and it carries one. Without such a skill
 * the compiler writes one from the command (ADR-005, as amended in AINST-26), and every
 * provider requires a description of a skill (`docs/PROVIDERS.md`, "Skills: frontmatter
 * beyond name and description"), so the command has to supply it. This is the one rule
 * of the format that looks at two fragments at once, which is why it runs here rather
 * than in the frontmatter parser. Matched on the exact name, as the fusion itself is.
 */
function undescribedCommands(fragments: readonly Fragment[]): Set<Fragment> {
  const skills = new Set(
    fragments.filter((fragment) => fragment.kind === "skill").map((skill) => skill.name),
  );
  return new Set(
    fragments.filter(
      (fragment) =>
        fragment.kind === "command" &&
        fragment.description === undefined &&
        !skills.has(fragment.name),
    ),
  );
}

/** The fragments of one kind, in the area's own stable order. */
export function fragmentsOfKind(
  area: AuthoringArea,
  kind: FragmentKind,
): Fragment[] {
  return area.fragments.filter((fragment) => fragment.kind === kind);
}

/**
 * Renders an area's problems as one message per line, for a caller reporting them.
 *
 * Kept here rather than in the CLI so the Check Engine (`src/check.ts`) and the
 * compile command phrase a load failure identically.
 */
export function describeProblems(area: AuthoringArea): string {
  return area.problems.map((problem) => problem.message).join("\n");
}
