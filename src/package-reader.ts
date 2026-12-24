import { statSync } from "node:fs";
import { isAbsolute, join, posix, resolve, sep } from "node:path";

import { machineSkillDirectories, SKILL_FILE } from "./capability-compiler.ts";
import {
  AUTHORING_AREA,
  backslashedPath,
  differenceBetween,
  foldedName,
  unusableName,
  type Fragment,
} from "./fragments.ts";
import { MACHINE_ROOT_VARIABLE } from "./global-locations.ts";
import { readHandWrittenFrontmatter, scalarText } from "./hand-written-frontmatter.ts";
import {
  overlapRelation,
  samePath,
  writtenDirectories,
} from "./machine-locations.ts";
import {
  errnoOf,
  filesBelow,
  isJsonObject,
  presence,
  readCopy,
  readUtf8,
  sortedEntries,
  type CopiedFile,
} from "./presence.ts";
import type { OutputFile } from "./rendering.ts";
import type { MachineTarget } from "./target.ts";

/**
 * The Package Reader (`docs/ARCHITECTURE.md` §3, ADR-013): where other repositories'
 * skills enter a machine-level compile.
 *
 * The machine source declares its packages in one file beside its fragments, each a
 * directory of finished skills under the home directory, and the compile copies every
 * skill of every package into each machine-level skill directory, as it places a skill of
 * its own. Nothing is rendered: a package is already in the format every provider reads
 * (`docs/PROVIDERS.md`, "Skills"), so this module's job is to check that it is, and to
 * name the copies. The Output Writer records, prunes and compares them as it does a
 * skill's resource files (ADR-010), which is why a package skill gets `--check`, the
 * manifest and the unlisted-file guard without any code of its own.
 *
 * **It reads and never writes.** It does not fetch, pull or write a package (FR-33): the
 * checkout is copied as this machine has it, and keeping it current is the integrator's
 * work, done before the compile. A repository reads no package at all (FR-32).
 *
 * **Every problem refuses the whole compile.** A package that is missing or holds a
 * malformed skill contributes no files, so writing the rest would prune its skills from
 * every provider as stale, on this machine only and without a word. That is the
 * loader's stance on a fragment that fails to load (`AuthoringProblemsError`), and like
 * the loader this collects every problem of a run before it refuses, so one mistake does
 * not hide the next.
 */

/** The declaration's file name, at the top level of the authoring area (ADR-013). */
export const PACKAGES_FILE = "packages.json";

/** How a package's path has to begin: under the home directory, on any machine. */
const HOME_PREFIX = "~/";

/** One file of a package skill, `SKILL.md` included, as every copy of it is written. */
export interface PackageSkillFile extends CopiedFile {
  /** Below the skill's directory, with forward slashes, for example `scripts/run.sh`. */
  path: string;
}

/** One skill of a declared package, ready to be copied. */
export interface PackageSkill {
  /** Its directory's name, which is the name every provider finds it by. */
  name: string;
  /**
   * The skill as the declaration reaches it, `~/.envi/agent-skills/deploy`: what a
   * message names, and what an output file records as its source.
   */
  sourcePath: string;
  files: readonly PackageSkillFile[];
}

/**
 * Raised when the package declaration cannot be used as it stands: one of its packages
 * is refused, a skill in one is malformed or collides with another skill, or a repository
 * holds a declaration at all.
 *
 * Its message is written for the person who ran the command, so the CLI reports it as it
 * is (`src/cli.ts`). It is raised before anything is planned, so nothing is written.
 */
export class PackageProblemsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PackageProblemsError";
  }
}

/** One entry of the declaration, resolved for this run. */
interface DeclaredPackage {
  /** As written, `~/.envi/agent-skills`, which every message names. */
  path: string;
  /** Resolved against the home directory this run's defaults lie under. */
  resolved: string;
}

/** The declaration's absolute path inside a source. */
function declarationOf(root: string): string {
  return join(root, AUTHORING_AREA, PACKAGES_FILE);
}

const SHAPE =
  `${PACKAGES_FILE} holds one object, {"packages": [{"path": "~/..."}]}, a list of ` +
  "the directories of skills this machine source includes (ADR-013).";

/**
 * Why a declared path cannot name a package, or undefined when it can.
 *
 * Under the home directory and nowhere else, so one declaration holds on every machine
 * although the home differs (`/Users/...` on one, `/home/...` on another), and a run aimed
 * at a scratch home reads the packages of that home (FR-26, FR-29).
 */
function pathFormProblem(path: string, home: string): string | undefined {
  if (isAbsolute(path)) {
    return (
      "is absolute, so it would hold on this machine only. Write it under the home " +
      `directory, as ${HOME_PREFIX}...`
    );
  }
  if (!path.startsWith(HOME_PREFIX)) {
    return `does not start with ${HOME_PREFIX}. Write it under the home directory, as ${HOME_PREFIX}...`;
  }
  const resolved = resolve(home, path.slice(HOME_PREFIX.length));
  const base = home.endsWith(sep) ? home : `${home}${sep}`;
  // The home itself is left to the placement check, which says what it holds.
  if (resolved !== home && !resolved.startsWith(base)) {
    return `climbs out of the home directory, to ${resolved}. Name a directory under it.`;
  }
  return undefined;
}

/**
 * The declared packages, each resolved, with every problem of the declaration itself
 * added to `problems`. A file that is not the declaration's shape yields no package at
 * all, an entry that is wrong yields none for that entry, and neither stops the others
 * being checked.
 */
function readDeclaration(
  target: MachineTarget,
  problems: string[],
): DeclaredPackage[] {
  const declaration = declarationOf(target.root);
  // Lines name the file by its name alone: the message's first line gives its path.
  const file = PACKAGES_FILE;
  const found = presence(declaration);
  if (found === "absent") return [];
  if (found !== "file") {
    problems.push(`${file} is a ${found}, not a file. ${SHAPE}`);
    return [];
  }
  const text = readUtf8(declaration);
  if (text === undefined) {
    problems.push(`${file} is not valid UTF-8.`);
    return [];
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    problems.push(
      `${file} is not valid JSON (${error instanceof Error ? error.message : String(error)}). ${SHAPE}`,
    );
    return [];
  }
  if (!isJsonObject(parsed)) {
    problems.push(`${file} does not hold an object. ${SHAPE}`);
    return [];
  }
  for (const key of Object.keys(parsed)) {
    if (key === "packages") continue;
    problems.push(
      `${file} has the key "${key}", which the declaration does not take. ${SHAPE}`,
    );
  }
  const list = parsed["packages"];
  if (!Array.isArray(list)) {
    problems.push(
      `${file} ${list === undefined ? "has no" : "has a"} "packages" ` +
        `${list === undefined ? "list" : "key that is not a list"}. ${SHAPE}`,
    );
    return [];
  }

  const home = target.locations.home;
  const declared: DeclaredPackage[] = [];
  for (const [index, entry] of list.entries()) {
    const label = `packages[${index}]`;
    if (!isJsonObject(entry)) {
      problems.push(`${label} is not an object with a "path". ${SHAPE}`);
      continue;
    }
    // An object rather than a bare string, so that a field added later does not change
    // the shape of every entry; until then every other key is a typo or a field that
    // does not exist yet, and silently ignoring it would read as one that took effect.
    const unknown = Object.keys(entry).filter((key) => key !== "path");
    for (const key of unknown) {
      problems.push(`${label} has the key "${key}", which an entry does not take. ${SHAPE}`);
    }
    const path = entry["path"];
    if (typeof path !== "string") {
      problems.push(`${label} has no "path" string. ${SHAPE}`);
      continue;
    }
    if (unknown.length > 0) continue;
    const formProblem = pathFormProblem(path, home);
    if (formProblem !== undefined) {
      problems.push(`${label}, "${path}", ${formProblem}`);
      continue;
    }
    const resolved = resolve(home, path.slice(HOME_PREFIX.length));
    const earlier = declared.find((other) => samePath(other.resolved, resolved));
    if (earlier !== undefined) {
      problems.push(
        `${label}, "${path}", declares ${resolved} a second time, which ` +
          `"${earlier.path}" declares already. Declare each package once.`,
      );
      continue;
    }
    declared.push({ path, resolved });
  }
  return declared;
}

/**
 * Why a package may not be read from where it is, or undefined when it may.
 *
 * Read from a directory the run writes, each compile would copy what the last one wrote;
 * read from the machine source, one skill would have two sources in one repository. Both
 * are asked the way the main checkout's compile would ask them, so a worktree's check or
 * a compile into a scratch home refuses exactly what that compile would: the configured
 * main checkout counts as the source too, and each directory counts where this run
 * writes it and wherever a CLI reads it on this machine. The comparisons, and the places,
 * are the ones the CLI applies to the root (`machineRootProblem`).
 */
function placementProblem(declared: DeclaredPackage, target: MachineTarget): string | undefined {
  const { locations } = target;
  const configured = locations.configuredRoot;
  const places = [
    { path: target.root, label: `the machine source, ${target.root}` },
    ...(configured === undefined || samePath(configured, target.root)
      ? []
      : [
          {
            path: configured,
            label: `the machine source's main checkout, ${configured} (${MACHINE_ROOT_VARIABLE})`,
          },
        ]),
    ...writtenDirectories(locations).flatMap((directory) => [
      {
        path: directory.path,
        label: `${directory.spec.description}, ${directory.path}, which a machine-level compile writes`,
      },
      ...directory.live
        .filter((place) => place !== directory.path)
        .map((place) => ({
          path: place,
          label: `${directory.spec.description} as a CLI reads it, ${place}, which a live compile writes`,
        })),
    ]),
  ];
  for (const { path, label } of places) {
    const relation = overlapRelation(declared.resolved, path);
    if (relation === undefined) continue;
    const where =
      relation === "same" ? "is" : relation === "inside" ? "lies inside" : "holds";
    return (
      `${declared.path} (${declared.resolved}) ${where} ${label}. A package is read ` +
      "from outside both the machine source and every directory a compile writes: from " +
      "an output, each compile would copy what the last one wrote, and from the source, " +
      "a skill would have two sources in one repository (ADR-013)."
    );
  }
  return undefined;
}

/** The skill `name` of a package, or nothing, with its problems added. */
function readSkill(
  declared: DeclaredPackage,
  name: string,
  problems: string[],
): PackageSkill | undefined {
  const sourcePath = posix.join(declared.path, name);
  const nameProblem = unusableName(name);
  if (nameProblem !== undefined) {
    problems.push(`${sourcePath} ${nameProblem}`);
    return undefined;
  }

  const directory = join(declared.resolved, name);
  const walked = filesBelow(directory);
  if ("symlink" in walked) {
    problems.push(
      `${posix.join(sourcePath, walked.symlink)} is a symlink inside a package skill, ` +
        "which is refused: what it points at is another tree, which the copy would " +
        "follow and nothing would record (ADR-013, ADR-010).",
    );
    return undefined;
  }
  const backslashed = backslashedPath(walked.files);
  if (backslashed !== undefined) {
    problems.push(
      `${posix.join(sourcePath, backslashed)} has a backslash in its path, which is a ` +
        "path separator in an output path this tool writes, so it cannot be copied.",
    );
    return undefined;
  }
  if (!walked.files.includes(SKILL_FILE)) {
    problems.push(
      `${sourcePath} has no ${SKILL_FILE}, which is the file every provider reads a ` +
        "skill from. Every subdirectory of a package is a skill (ADR-013).",
    );
    return undefined;
  }

  // Read once: what is checked below is what is copied, even if the checkout changes
  // while the compile runs.
  const files: PackageSkillFile[] = walked.files.map((path) => ({
    path,
    ...readCopy(join(directory, ...path.split("/"))),
  }));
  const skillFile = posix.join(sourcePath, SKILL_FILE);
  const text = files.find((file) => file.path === SKILL_FILE)?.content;
  if (typeof text !== "string") {
    problems.push(`${skillFile} is not valid UTF-8.`);
    return undefined;
  }
  const read = readHandWrittenFrontmatter(text);
  if ("problem" in read) {
    problems.push(
      `${skillFile}, line ${read.problem.line}: in its frontmatter, ${read.problem.message}`,
    );
    return undefined;
  }
  if (!read.present) {
    problems.push(
      `${skillFile} does not open with a closed frontmatter block, so it has neither the ` +
        "name nor the description every provider requires of a skill.",
    );
    return undefined;
  }

  // Only these two keys are read, the two every provider requires (`docs/PROVIDERS.md`,
  // "Skills: frontmatter beyond name and description"). Everything else is copied as it
  // is, since a package names no provider, and which provider a key is for would be this
  // tool's guess (ADR-013).
  let valid = true;
  const nameEntry = read.entries.find((entry) => entry.key === "name");
  if (nameEntry === undefined) {
    problems.push(
      `${skillFile} has no name in its frontmatter, which every provider requires of a ` +
        `skill. Add "name: ${name}".`,
    );
    valid = false;
  } else {
    const declaredName = scalarText(nameEntry);
    if (declaredName !== name) {
      problems.push(
        `${skillFile}, line ${nameEntry.line}, declares name "${declaredName}", and its ` +
          `directory is named "${name}". A skill is copied under its directory's name, ` +
          "so make the two agree in the package.",
      );
      valid = false;
    }
  }
  const descriptionEntry = read.entries.find((entry) => entry.key === "description");
  if (descriptionEntry === undefined || scalarText(descriptionEntry) === "") {
    problems.push(
      `${skillFile} has ${descriptionEntry === undefined ? "no" : "an empty"} ` +
        "description in its frontmatter, and every provider decides whether to use a " +
        "skill by its description.",
    );
    valid = false;
  }
  return valid ? { name, sourcePath, files } : undefined;
}

/** A filesystem error met while reading `what`, as a problem; anything else is rethrown. */
function unreadable(what: string, error: unknown): string {
  const code = errnoOf(error);
  if (code === undefined) throw error;
  return `${what} could not be read (${code}): ${(error as Error).message}`;
}

/** The skills of one declared package, with every problem in it added to `problems`. */
function readPackage(
  declared: DeclaredPackage,
  target: MachineTarget,
  problems: string[],
): PackageSkill[] {
  const placement = placementProblem(declared, target);
  if (placement !== undefined) {
    problems.push(placement);
    return [];
  }
  const where = `${declared.path} (${declared.resolved})`;

  let entries;
  try {
    if (!statSync(declared.resolved).isDirectory()) {
      problems.push(`${where} is not a directory. A package is a directory of skills.`);
      return [];
    }
    entries = sortedEntries(declared.resolved);
  } catch (error) {
    if (errnoOf(error) === "ENOENT") {
      problems.push(
        `${where} does not exist. Clone it on this machine before compiling, or drop it ` +
          `from ${PACKAGES_FILE}. A missing package is refused rather than skipped, since ` +
          "skipping it would prune its skills from every provider here (ADR-013).",
      );
    } else {
      problems.push(unreadable(where, error));
    }
    return [];
  }

  const skillNames: string[] = [];
  let linked = false;
  for (const entry of entries) {
    // A `.git`, an editor's swap directory, a `.DS_Store`: nothing of the package's.
    if (entry.name.startsWith(".")) continue;
    if (entry.isSymbolicLink()) {
      problems.push(
        `${posix.join(declared.path, entry.name)} is a symlink in a package, which is ` +
          "refused: what it points at is another tree. Declare the directory it points " +
          "into instead (ADR-013).",
      );
      linked = true;
      continue;
    }
    if (entry.isDirectory()) {
      skillNames.push(entry.name);
      continue;
    }
    // A file beside the skills, a `README.md` say, belongs to no skill and is left
    // alone. A `SKILL.md` here is the one that is not: it means this directory is a
    // skill, declared in place of the directory that holds it.
    if (entry.name === SKILL_FILE) {
      const parent = posix.dirname(declared.path.replace(/\/+$/, ""));
      problems.push(
        `${where} has a ${SKILL_FILE} at its top level, so it is a single skill ` +
          "declared in place of the package that holds it. Declare its parent " +
          `directory, ${parent === "~" ? HOME_PREFIX : parent}, instead.`,
      );
      return [];
    }
  }
  if (skillNames.length === 0 && !linked) {
    problems.push(
      `${where} holds no skill. A package is a directory of skills, one per ` +
        `subdirectory, each with a ${SKILL_FILE}, so check the path.`,
    );
    return [];
  }

  // Each skill on its own, so that one that cannot be read does not hide a problem in the
  // next, and the valid ones still go on to the collision check: a refused run names
  // every problem it can find at once.
  return skillNames.flatMap((name) => {
    try {
      return readSkill(declared, name, problems) ?? [];
    } catch (error) {
      problems.push(unreadable(posix.join(declared.path, name), error));
      return [];
    }
  });
}

/**
 * Every collision between a package skill and another skill, one line each.
 *
 * A skill name has exactly one source on a machine (ADR-013), and either winner would
 * shadow a skill without a word. Against the source's own skills, and its commands too,
 * since Codex and Antigravity receive a command as a skill of its name (FR-21), which
 * would land on the package skill's files. Not against a subagent, which is written to
 * directories of its own. Names are folded as the loader folds them, since it is the
 * output paths that have to differ (`foldedName`).
 */
export function packageCollisions(
  skills: readonly PackageSkill[],
  own: readonly Fragment[],
): string[] {
  const owners = new Map<string, Fragment[]>();
  for (const fragment of own) {
    if (fragment.kind !== "skill" && fragment.kind !== "command") continue;
    const key = foldedName(fragment.name);
    owners.set(key, [...(owners.get(key) ?? []), fragment]);
  }
  const groups = new Map<string, PackageSkill[]>();
  for (const skill of skills) {
    const key = foldedName(skill.name);
    groups.set(key, [...(groups.get(key) ?? []), skill]);
  }

  const problems: string[] = [];
  for (const [key, group] of groups) {
    for (const skill of group) {
      const taken = owners.get(key);
      if (taken === undefined) continue;
      const names = [...new Set([skill.name, ...taken.map((fragment) => fragment.name)])];
      problems.push(
        `${skill.sourcePath} is a package skill named "${skill.name}", and the machine ` +
          `source's ${taken
            .map(
              (fragment) =>
                `${AUTHORING_AREA}/${fragment.sourcePath} (kind: ${fragment.kind})`,
            )
            .join(" and ")} ` +
          `${taken.length === 1 ? "takes" : "take"} ` +
          (names.length === 1
            ? "the same name"
            : `a name differing from it only in ${differenceBetween(names)}`) +
          ", so both would be written to one skill directory. A skill name has one " +
          "source on a machine (ADR-013): rename the source's own, or drop the package " +
          `from ${PACKAGES_FILE}.`,
      );
    }
    if (group.length < 2) continue;
    const names = [...new Set(group.map((skill) => skill.name))];
    problems.push(
      `${group.map((skill) => skill.sourcePath).join(" and ")} are package skills ` +
        (names.length === 1
          ? `both named "${names[0] ?? ""}"`
          : `whose names (${names.map((name) => `"${name}"`).join(", ")}) differ only ` +
            `in ${differenceBetween(names)}`) +
        ", so they would be copied to one skill directory. A skill name has one source " +
        `on a machine (ADR-013): drop one of their packages from ${PACKAGES_FILE}, or ` +
        "rename one where it is maintained.",
    );
  }
  return problems;
}

/**
 * Reads every package the machine source declares, or refuses the compile.
 *
 * `own` is the source's loaded fragments, against whose skills and commands every
 * package skill's name is checked. No declaration means no packages, which is also how a
 * package removed from the declaration is pruned: its skills are no longer produced.
 *
 * @throws {PackageProblemsError} naming every problem the declaration, its packages and
 *   their skills have, before anything is written.
 */
export function readPackages(
  target: MachineTarget,
  own: readonly Fragment[],
): PackageSkill[] {
  const problems: string[] = [];
  const skills = readDeclaration(target, problems).flatMap((declared) =>
    readPackage(declared, target, problems),
  );
  problems.push(...packageCollisions(skills, own));
  if (problems.length > 0) {
    throw new PackageProblemsError(
      `${problems.length} problem(s) with the packages ${declarationOf(target.root)} ` +
        `declares, ~ standing for ${target.locations.home}, so nothing was compiled:\n` +
        problems.join("\n"),
    );
  }
  return skills;
}

/**
 * Every file of every package skill, at each machine-level skill directory.
 *
 * The directories are the capability compiler's own Skill rows (`machineSkillDirectories`),
 * so a package skill lands exactly where a skill of the source's own does: Claude Code's,
 * the shared one and Antigravity's (`docs/REQUIREMENTS.md` §4.1). `SKILL.md` is copied
 * like every other file, byte for byte, its frontmatter included (FR-28).
 */
export function packageSkillFiles(skills: readonly PackageSkill[]): OutputFile[] {
  const directories = machineSkillDirectories();
  return skills.flatMap((skill) =>
    directories.flatMap((directory) =>
      skill.files.map((file) => ({
        path: posix.join(directory, skill.name, file.path),
        content: file.content,
        executable: file.executable,
        sourcePath: skill.sourcePath,
      })),
    ),
  );
}

/**
 * Why a repository's authoring area cannot be compiled with the declaration it holds, or
 * undefined when it holds none (FR-32).
 *
 * A repository's output is committed and has to compile the same wherever it is checked
 * out, its pipeline included, where no home directory holds a package. Refused rather
 * than ignored, since an ignored declaration would look like one that took effect. It is
 * also what a machine source compiled without `--machine` meets.
 */
export function repositoryPackagesProblem(root: string): string | undefined {
  const file = declarationOf(root);
  if (presence(file) === "absent") return undefined;
  return (
    `${file} declares packages, which only a machine-level compile reads (ADR-013, ` +
    "FR-32). A repository's output is committed and has to compile the same wherever " +
    "it is checked out, its pipeline included, where no home directory holds a " +
    "package. If this is the machine source, compile it with --machine; otherwise " +
    "remove the file."
  );
}
