import {
  copyFileSync,
  mkdirSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";

import {
  capabilitySourceDirectories,
  planCapabilityMigration,
} from "./capability-migration.ts";
import { placeDefaultRule } from "./default-rule.ts";
import { AUTHORING_AREA } from "./fragments.ts";
import {
  competingRefusal,
  judgeEntryFiles,
  onboardingShape,
} from "./onboarding-shape.ts";
import {
  directoryOf,
  manifestOf,
  MANIFEST_PATH,
  symlinkedSegments,
  symlinkedStateDirectory,
  writeSeedManifest,
} from "./output-writer.ts";
import { absolute, presence } from "./presence.ts";
import {
  importsIn,
  planRuleFragments,
  readRuleSources,
  RULE_FRAGMENT_DIR,
  scopedRulesRefusal,
} from "./rule-migration.ts";
import { capabilityDirectoriesFor, locate, type Target } from "./target.ts";

/**
 * Onboarding: the one-time migration of a target's existing hand-written instruction
 * files into an authoring area (ADR-008), plus, for a repository, the one fragment it
 * writes itself: the default rule telling every agent that these files are compiled
 * (`src/default-rule.ts`, ADR-012).
 *
 * Runs once per target and never again. `compile` refuses a target with no authoring
 * area rather than inventing one, so this is the only place a `.agent-instructions/`
 * comes into existence, and the only place that reads a file Claude Code wrote by hand
 * rather than one this tool produced.
 *
 * Two guarantees shape everything below. Nothing existing is deleted or modified, so
 * the migration is reviewable as an ordinary `git diff` of the *next* command's output
 * rather than of this one's (FR-6). And nothing is classified by guesswork: where the
 * target holds a second entry file whose relationship to `CLAUDE.md` cannot be
 * determined, the run refuses and says which files to reconcile first.
 *
 * The manifest is written here even though nothing this run produced is a compiled
 * output file. That is ADR-007 as amended: the originals stay on disk, and the write
 * side refuses any existing path no manifest lists, so without seeding it the first
 * `compile` would refuse every file this command just migrated from.
 *
 * This module is the sequence: the checks about the target as a whole, which step's
 * refusals come first, and every write. What each step decides lives beside it: which
 * files the target's scope refuses or claims (`src/onboarding-shape.ts`), how `CLAUDE.md`
 * and the rules files become fragments (`src/rule-migration.ts`), the same for skills,
 * commands and subagents (`src/capability-migration.ts`), and where the default rule
 * goes (`src/default-rule.ts`). None of them writes anything or throws a refusal of its
 * own, so every refusal is raised here, before the first write.
 *
 * The target's scope reaches exactly four decisions, each marked below and each read
 * from `OnboardingShape`: which entry files are refused rather than classified, where
 * the entry file and the rules files are read from, whether the default rule is written,
 * and which other providers' global files the manifest has to claim before the first
 * compile can write them (ADR-003). Every guard between them is shared, because a
 * hand-written Claude Code directory carries the same symlinks, encodings and scoped
 * rules files that a hand-written repository does.
 *
 * For a machine target every file read is in the provider directories rather than in
 * the root, which is a repository of its own and receives only the fragments: a path
 * here is an output path of the target, and `locate` turns it into a file
 * (`src/target.ts`).
 */

/**
 * A refusal aimed at whoever ran the command, carrying a message they can act on.
 *
 * Its own type for the same reason `ObstructedPathError` has one: the CLI reports it and
 * exits, rather than letting an expected refusal surface as an unhandled exception
 * (`src/cli.ts`).
 */
export class InitRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InitRefusedError";
  }
}

export interface InitResult {
  /**
   * Fragments written, relative to the target root, in a stable order. The migrated ones
   * and the default rule alike, since both are what the first compile reads.
   */
  fragments: readonly string[];
  /**
   * The fragments this run wrote itself rather than migrated, relative to the target root
   * (ADR-012). The default rule for a repository; empty for a machine target, which the
   * rule's text does not describe, and for a repository whose own rules file already
   * yields a fragment of that name, which is migrated instead and never overwritten.
   */
  defaults: readonly string[];
  /**
   * The migrated fragment that took the default rule's name, relative to the target
   * root, when one did; it was kept as written and the default left out. Undefined for
   * a machine target, which never gets the default.
   */
  defaultKeptOutBy: string | undefined;
  /**
   * Every path the migration read from, now listed in the manifest.
   *
   * A source whose content was empty appears here without a fragment beside it: the
   * migration did take it over, it simply had nothing to carry across.
   */
  migrated: readonly string[];
  /**
   * Paths the manifest claims that nothing was migrated from, in a stable order.
   *
   * A machine target's `.config/opencode/AGENTS.md`, `.gemini/GEMINI.md` and
   * `.codex/AGENTS.md` when they exist and hold nothing: the first compile writes them, so
   * without the claim it would refuse them, and there was no content to carry into a
   * fragment. Empty for a repository target, which has no such files.
   */
  claimed: readonly string[];
  /**
   * The migrated paths that held nothing, in the order they were read.
   *
   * They produced no fragment, so the first `compile` removes them as output it no
   * longer generates. Reported rather than left to be discovered in that diff.
   */
  empty: readonly string[];
  /**
   * Every migrated source holding a Claude Code `@path` import, with the lines found.
   *
   * Migrated as written, so Claude Code keeps expanding them, and reported because the
   * other three providers read the line as text pointing nowhere (`docs/PROVIDERS.md`,
   * "Claude Code: entry file").
   */
  imports: readonly { sourcePath: string; lines: readonly string[] }[];
  /**
   * Symlinked skills, commands and subagents in Claude Code's directories, left where they
   * are and not claimed: each was installed from another repository and is maintained
   * there (ADR-008, as amended in AINST-26).
   */
  external: readonly string[];
  /**
   * Migrated capabilities whose original declared no description, with the one taken from
   * the first paragraph of their text that is not a heading (`openingParagraph` in
   * `src/capability-migration.ts`, ADR-008). Reported so a person checks it before the first
   * compile hands it to every provider.
   */
  derived: readonly { fragmentPath: string; description: string }[];
  /**
   * Other providers' capability directories that already hold content, with how many
   * files each holds.
   *
   * Claude Code's own directories are migrated (ADR-008, as amended in AINST-26). A file a
   * person placed by hand in another provider's directory is not, since the compile writes
   * those from the fragments; it is reported so that a compile refusing to overwrite one of
   * them is expected rather than surprising (FR-6).
   */
  unmigrated: readonly { path: string; files: number }[];
  /** The manifest this run seeded, as a message names it (`manifestOf`). */
  manifestPath: string;
}

/**
 * Whether the target itself is a directory, following symlinks unlike `presence`.
 *
 * The target root is the one path a link through is right for: a working copy reached
 * as `~/dev/repo` may legitimately be a symlink, and refusing that would refuse a
 * repository over how its own path was written. Everything *inside* the target is
 * checked without following, because there a link is a file whose real location no
 * message would name. `src/cli.ts` has the same check for compile.
 */
function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * How many files a capability directory holds, counting recursively, or 0 if it is
 * absent.
 *
 * Recursive because a skill is a directory holding a `SKILL.md`, so a non-recursive
 * count of `.claude/skills/` is always zero however many skills are in it.
 */
function countFiles(target: Target, directory: string): number {
  let entries;
  try {
    entries = readdirSync(locate(target, directory), {
      withFileTypes: true,
      recursive: true,
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw error;
  }
  return entries.filter((entry) => entry.isFile()).length;
}

function writeFragment(absolutePath: string, content: string): void {
  mkdirSync(dirname(absolutePath), { recursive: true });
  writeFileSync(absolutePath, content, "utf8");
}

/**
 * Migrates the target into a fresh authoring area.
 *
 * Every refusal happens before the first write, so a refused run leaves the target
 * exactly as it found it. Synchronous, like the rest of the pipeline (see the note in
 * `src/cli.ts`).
 *
 * An interrupted run is a different matter: a write that fails part way through leaves
 * the area holding some fragments and no manifest, which the "already onboarded"
 * refusal below tells apart from a finished migration, because sending that target
 * to `compile` would only produce a second, more confusing refusal.
 *
 * @throws {InitRefusedError} if the target is not a directory, if it is already
 *   onboarded, or if it holds a file this command will not classify on the user's
 *   behalf.
 */
export function initTarget(target: Target): InitResult {
  const targetRoot = target.root;
  const shape = onboardingShape(target);
  // Without this a mistyped path is created rather than refused, since every check
  // below reads "absent" for a target that is not there and the write creates its own
  // parents. Compile guards the same mistake the same way (`src/cli.ts`).
  if (!isDirectory(targetRoot)) {
    throw new InitRefusedError(
      `${targetRoot} is not a directory, so there is nothing to onboard.`,
    );
  }

  const area = presence(absolute(targetRoot, AUTHORING_AREA));
  if (area === "directory") throw new InitRefusedError(onboardedAlready(target));
  if (area !== "absent") {
    throw new InitRefusedError(
      `${targetRoot} has something at ${AUTHORING_AREA} that is not a directory, so ` +
        "the authoring area cannot go there. Remove it and run init again.",
    );
  }

  // The machine manifest is not in the root, so a new root says nothing about whether
  // this machine was onboarded from another one. Seeding over that manifest would forget
  // every file it lists, and no later run would prune them (ADR-007, as amended in
  // AINST-57).
  const manifest = manifestOf(target);
  if (target.scope === "machine" && presence(manifest.file) !== "absent") {
    throw new InitRefusedError(
      `this machine has been onboarded already: ${manifest.label} lists what an earlier ` +
        "init or compile wrote here, and onboarding again would forget all of it, so " +
        "no later run could prune it.\n" +
        "The manifest belongs to the machine, not to a source: to compile from another " +
        "source, copy the authoring area there and compile that. Delete the manifest only " +
        "if no compile has run since the init that wrote it.",
    );
  }

  // Before the entry-file checks, because every one of them below a linked directory
  // would otherwise be answered by following the link and reporting on another tree.
  // The competing files' own directories are checked for the same reason: a machine
  // target's `.gemini/GEMINI.md` is claimed and later pruned on the strength of an
  // `lstat` that does not follow the file but does follow `.gemini` above it.
  const checkedDirs = [
    ...new Set(
      [
        directoryOf(shape.entryFile),
        shape.rulesDir,
        ...shape.competing.map(directoryOf),
        ...shape.unwritten.map(directoryOf),
        // Added in AINST-12, so this refusal keeps covering everywhere a later compile
        // writes rather than only where the rules go. `planOutput` checks them too, but
        // finding it here costs one onboarding instead of an onboarding that succeeds
        // and a first compile that refuses (`src/output-writer.ts`).
        ...capabilityDirectoriesFor(target),
      ].filter((path) => path !== ""),
    ),
  ];
  // More than one can come back now that more than one directory is checked, which was
  // impossible while this was a single call, so the sentence counts.
  const linkedDirs = [
    ...new Set([
      ...symlinkedStateDirectory(target),
      ...checkedDirs.flatMap((path) => symlinkedSegments(target, path)),
    ]),
  ];
  if (linkedDirs.length > 0) {
    const one = linkedDirs.length === 1;
    throw new InitRefusedError(
      `refusing to onboard ${targetRoot}: ${one ? "a directory" : `${linkedDirs.length} directories`} ` +
        `on the way to the files this tool manages ${one ? "is a symlink" : "are symlinks"}, ` +
        `so the files under ${one ? "it" : "them"} live in the tree the link points into, ` +
        "and this tool would take ownership of them there:\n" +
        `${linkedDirs.map((path) => `  ${path}`).join("\n")}\n` +
        `Replace ${one ? "it" : "each one"} with a real directory and run init again.`,
    );
  }

  // Where the scope decides, first of four: which entry files refuse the run, and which
  // empty ones of the other providers are claimed instead (`judgeEntryFiles`).
  const { claimed, competing } = judgeEntryFiles(target, shape);
  if (competing.length > 0) {
    throw new InitRefusedError(competingRefusal(target, shape, competing));
  }

  // Where the scope decides, second of four: the entry file and the rules directory read
  // from. A target with neither has nothing migrated, which leaves a repository with the
  // default rule alone and a machine target with an empty area.
  const sources = readRuleSources(target, shape);
  if ("refusal" in sources) throw new InitRefusedError(sources.refusal);

  // Skills, commands and subagents: planned in full before anything is written, so a
  // refusal about any of them still leaves the target untouched.
  const capabilities = planCapabilityMigration(target);
  if (capabilities.problems.length > 0) {
    throw new InitRefusedError(
      `refusing to onboard ${targetRoot}: ${capabilities.problems.length} hand-written ` +
        "skill(s), command(s) or subagent(s) cannot be migrated as they are:\n" +
        `${capabilities.problems.map((problem) => `  ${problem}`).join("\n")}\n` +
        "Fix each one in place and run init again (ADR-008).",
    );
  }

  const scoped = scopedRulesRefusal(target, shape.rulesDir, sources);
  if (scoped !== undefined) throw new InitRefusedError(scoped);

  // The first write, and for a machine target a write outside the root: a manifest
  // directory that cannot be created stops the run before any fragment exists.
  mkdirSync(dirname(manifest.file), { recursive: true });

  const rules = planRuleFragments(sources);
  const fragments: string[] = [];
  for (const fragment of rules.fragments) {
    writeFragment(absolute(targetRoot, fragment.path), fragment.content);
    fragments.push(fragment.path);
  }

  // Where the scope decides, third of four: the default rule, for a repository only
  // (ADR-012). Only rules fragments have been written at this point, which are the ones
  // that can take its name.
  const defaults: string[] = [];
  const placement = shape.writesDefaultRule ? placeDefaultRule(fragments) : undefined;
  if (placement !== undefined && "fragment" in placement) {
    writeFragment(absolute(targetRoot, placement.fragment.path), placement.fragment.content);
    fragments.push(placement.fragment.path);
    defaults.push(placement.fragment.path);
  }

  for (const migration of capabilities.migrations) {
    writeFragment(absolute(targetRoot, migration.fragmentPath), migration.content);
    fragments.push(migration.fragmentPath);
    for (const resource of migration.resources) {
      const to = absolute(targetRoot, resource.to);
      mkdirSync(dirname(to), { recursive: true });
      // A copy rather than a read and a write, because it keeps the file's mode: a script
      // the skill runs by path has to stay executable in the source too (ADR-010).
      copyFileSync(locate(target, resource.from), to);
    }
  }
  const capabilitySources = capabilities.migrations.flatMap((migration) => [
    migration.source,
    ...migration.resources.map((resource) => resource.from),
  ]);

  // Last, so a failure part way through the fragments leaves no manifest claiming
  // files nothing was migrated from. The area itself is created even when there was
  // nothing to migrate, since that is what onboarding a target means.
  //
  // Where the scope decides, fourth of four: `claimed` adds the other providers' global
  // files that already exist and hold nothing, without which the first compile would
  // refuse them (ADR-003, ADR-007 as amended).
  mkdirSync(absolute(targetRoot, RULE_FRAGMENT_DIR), { recursive: true });
  writeSeedManifest(target, [...sources.paths, ...capabilitySources, ...claimed]);

  const migratedFrom = new Set(capabilitySourceDirectories());
  const unmigrated = capabilityDirectoriesFor(target)
    .filter((path) => !migratedFrom.has(path))
    .map((path) => ({ path, files: countFiles(target, path) }))
    .filter(({ files }) => files > 0);

  return {
    fragments: [...fragments].sort(),
    defaults,
    defaultKeptOutBy:
      placement !== undefined && "keptOutBy" in placement ? placement.keptOutBy : undefined,
    migrated: [...sources.paths, ...capabilitySources],
    claimed,
    empty: rules.empty,
    imports: importsIn(sources),
    external: capabilities.external,
    derived: capabilities.migrations.flatMap((migration) =>
      migration.derivedDescription === undefined
        ? []
        : [{ fragmentPath: migration.fragmentPath, description: migration.derivedDescription }],
    ),
    unmigrated,
    manifestPath: manifest.label,
  };
}

/**
 * The refusal for a root that already has an authoring area.
 *
 * In a repository a finished migration always leaves a manifest beside the area, so an
 * area without one is a run that died part way through, and saying "use compile" there
 * sends the user to a command that refuses in turn, naming files they never touched. The
 * machine manifest is not in the root, and an area there is usually a committed one,
 * cloned onto this machine, so the advice to delete it would destroy the source. Init
 * writes the machine manifest last, so where one exists the area is a finished one and no
 * removal is suggested at all; where none does, the message says how to tell an
 * interrupted init from a clone.
 */
function onboardedAlready(target: Target): string {
  const root = target.root;
  if (target.scope === "machine") {
    const manifest = manifestOf(target);
    const onboarded =
      `${root} already has ${AUTHORING_AREA}/, so it has been onboarded already. init ` +
      "migrates a source once; compile it from here on, on this machine as on any other.";
    if (presence(manifest.file) !== "absent") return onboarded;
    return (
      `${onboarded}\nIf an init stopped part way here, this machine has no manifest yet ` +
      `(${manifest.label}) and git status shows the area as untracked: only then remove ` +
      "the area and run init again."
    );
  }
  return presence(absolute(root, MANIFEST_PATH)) === "absent"
    ? `${root} has a ${AUTHORING_AREA}/ with no ${MANIFEST_PATH}, which is ` +
        "what an interrupted init leaves behind. Remove that directory and run " +
        "init again; nothing outside it was changed."
    : `${root} already has ${AUTHORING_AREA}/, so it has been onboarded ` +
        "already. init migrates a target once; use compile from here on.";
}
