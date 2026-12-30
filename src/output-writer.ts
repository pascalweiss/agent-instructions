import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, posix } from "node:path";

import { AUTHORING_AREA, MANIFEST_FILE } from "./fragments.ts";
import { MACHINE_MANIFEST_FILE } from "./global-locations.ts";
import {
  samePath,
  type MachineLocations,
  type ResolvedDirectory,
} from "./machine-locations.ts";
import { absolute, isExecutableMode, isJsonObject } from "./presence.ts";
import type { OutputContent, OutputFile } from "./rendering.ts";
import {
  displayPath,
  externalOutputAreas,
  externalOutputPaths,
  locate,
  providerOf,
  type Target,
} from "./target.ts";

/**
 * The Output Writer: the only component that touches the target working tree
 * (`docs/ARCHITECTURE.md` §3).
 *
 * Two requirements meet here. FR-5 wants a second run against an unchanged authoring
 * area to change nothing at all, so the tool can be run after every edit without
 * filling `git status` with noise. FR-6 wants it to never destroy content it did not
 * produce. Both are answered by the same file, the manifest (ADR-007): a repository's
 * `.agent-instructions/manifest.json`, or the machine manifest in its own directory
 * (`manifestOf`). It lists the paths this tool owns, so a path it lists but no longer
 * produces is stale and goes, and a path on disk that it does not list belongs to
 * somebody else and is refused rather than overwritten.
 *
 * Nothing here knows what a rule is. It is handed already-rendered files, which is
 * what lets the Skill/Subagent compiler (AINST-12) inherit these guarantees rather
 * than reimplement them, and lets the machine-level mapping send a different set of
 * paths through the same code (ADR-003).
 *
 * A run is interruptible, not atomic. Files are written first, stale ones removed
 * next, and the manifest last, so a run killed part way through can leave a file it
 * created that the manifest does not yet list. The next run then refuses that path,
 * naming it, and moving it aside is the whole recovery. Writing the manifest twice to
 * close that window was considered and rejected: this is a one-shot local tool
 * writing a handful of small files, and the failure it would buy protection from ends
 * in a message that already says what to do.
 *
 * Ownership is decided by comparing paths as strings, which a case-insensitive
 * filesystem can disagree with. Renaming a fragment `git.md` to `Git.md` on macOS
 * derives an output path the manifest does not list while `lstat` still finds the old
 * file, so the run refuses rather than renaming. That is safe, since nothing is
 * written, and recovering means removing the old file once. Deciding ownership by
 * inode instead would fix it and would also require removing stale files before
 * writing new ones, since the two names are one file there; not worth the machinery
 * for a rename that happens once.
 */

/** A repository's manifest, relative to its root (ADR-007). */
export const MANIFEST_PATH = posix.join(AUTHORING_AREA, MANIFEST_FILE);

/** Where a target's manifest is, and how a message names it. */
export interface ManifestLocation {
  /** The absolute path. */
  readonly file: string;
  /** As a message names it: relative to a repository's root, absolute for the machine. */
  readonly label: string;
}

/**
 * Where a target's manifest lives (ADR-007).
 *
 * A repository's is committed with the repository, inside its authoring area. The machine
 * manifest is not inside the machine source at all: the files it lists are this
 * machine's, and a manifest that travelled with every pull of the source would describe
 * another machine's output (ADR-007, as amended in AINST-57). It lives in the state
 * directory instead, which a run aimed at a scratch home moves with the rest.
 */
export function manifestOf(target: Target): ManifestLocation {
  if (target.scope === "repository") {
    return { file: absolute(target.root, MANIFEST_PATH), label: MANIFEST_PATH };
  }
  const file = join(target.locations.state.path, MACHINE_MANIFEST_FILE);
  return { file, label: file };
}

/**
 * The manifest schema's version.
 *
 * ADR-007 fixed the file's name and purpose and deliberately left its fields to this
 * component, the first one to write a manifest. The shape is the smallest thing that
 * answers the questions asked of it: `generated` is the set of paths this tool owns,
 * sorted so the file's diff reflects what changed rather than what order a run
 * happened to produce it in, `version` is here so a later schema change is refused by
 * an older build instead of misread, and `scope` says which mapping produced the set
 * (`serializeManifest`), which is what keeps one mapping's run from pruning the other's
 * output.
 *
 * The version does not move for `scope`, nor for `directories`, the machine manifest's
 * record of where each provider directory was, nor for its entries naming a file by its
 * provider directory (AINST-57). A repository's manifest carries none of these, so a build
 * of either age reads it identically. The machine manifest lives where no build before
 * AINST-57 looks, in the state directory rather than inside a source, and no later build
 * reads the old place, so neither age can misread the other's (ADR-007, as amended in
 * AINST-57). Bumping would gain nothing and, since the check is strict equality in both
 * directions, make the new build refuse every manifest already committed to every
 * onboarded repository, none of whose contents changed at all. The same held for the
 * external areas AINST-12 added, which only widened the entries that pass the ownership
 * check.
 *
 * Deliberately no content hashes. Detecting a generated file someone hand-edited is
 * `--check`'s job (`src/check.ts`), which ADR-007 already named as the safety net for
 * exactly that, "not a reason to add a second tracking mechanism here".
 */
export const MANIFEST_VERSION = 1;

/** A manifest that could not be read, or was not written by a version this understands. */
export class ManifestError extends Error {
  /** The manifest as a message names it (`ManifestLocation.label`). */
  readonly manifestPath: string;

  constructor(manifestPath: string, detail: string) {
    super(`${manifestPath} ${detail}`);
    this.name = "ManifestError";
    this.manifestPath = manifestPath;
  }
}

/** One output path that already exists and belongs to somebody other than this tool. */
export interface OutputConflict {
  /** The output path, in the form the manifest records it. */
  path: string;
  /** The fragment that would have been written there, where one fragment produced it. */
  sourcePath?: string;
}

/**
 * Raised when writing would overwrite content this tool does not own (FR-6).
 *
 * Every conflicting path is collected before the error is raised, so one run reports
 * every file that has to be dealt with rather than one per attempt, and nothing is
 * written until every path has passed. That mirrors the loader, which also refuses a
 * whole area rather than leaving half of it compiled (AINST-3).
 */
export class OutputConflictError extends Error {
  readonly conflicts: readonly OutputConflict[];

  constructor(
    conflicts: readonly OutputConflict[],
    manifestPath: string,
    display: (path: string) => string,
  ) {
    // Listed as a person finds them, because this message asks somebody to go and move
    // the file, and `.gemini/GEMINI.md` is how this tool records a machine-level one
    // rather than where it is (`displayPath`). `conflicts` keeps the recorded form,
    // which is what a caller matching on a path needs.
    const lines = conflicts.map((conflict) => {
      const from =
        conflict.sourcePath === undefined
          ? ""
          : ` (${conflict.sourcePath} would replace it)`;
      return `  ${display(conflict.path)}${from}`;
    });
    super(
      `refusing to overwrite ${conflicts.length} file(s) that ${manifestPath} ` +
        `does not list:\n${lines.join("\n")}\n` +
        "Move each one aside, or list it in the manifest if it really is this " +
        "tool's output (ADR-007).",
    );
    this.name = "OutputConflictError";
    this.conflicts = conflicts;
  }
}

/**
 * Raised when a path this run has to replace or remove is neither a plain file nor a
 * symlink, a directory being the realistic case.
 *
 * Its own type rather than a bare `Error` because it is a refusal aimed at whoever ran
 * the command, not a wiring mistake in a caller: the CLI reports it and exits, the way
 * it reports a conflict, instead of letting it surface as an unhandled exception
 * (`src/cli.ts`).
 */
export class ObstructedPathError extends Error {
  /** Every obstructed path, in the form the manifest records it. */
  readonly paths: readonly string[];

  constructor(
    paths: readonly string[],
    manifestPath: string,
    display: (path: string) => string,
  ) {
    super(
      `${paths.length} path(s) ${manifestPath} lists are not files, so this run ` +
        "can neither replace nor remove them:\n" +
        `${paths.map((path) => `  ${display(path)}`).join("\n")}\n` +
        "Remove each one and compile again.",
    );
    this.name = "ObstructedPathError";
    this.paths = paths;
  }
}

/**
 * Raised when a directory on the way to something this run writes or prunes is a symlink.
 *
 * Its own type rather than a conflict, because the answer is different: a conflicting
 * file is moved aside, a symlinked directory is replaced with a real one. And it is
 * raised before anything is written, because every ownership decision below such a link
 * is about another tree. `src/init.ts` refuses the same shape at onboarding time and has
 * since AINST-7; this is the half of it a compile was missing, which mattered little
 * while the output was leaf files under `.claude/rules/` and matters more now that a run
 * creates and removes whole directories (AINST-12).
 */
export class SymlinkedDirectoryError extends Error {
  /** Every symlinked directory found, as a message names it (`symlinkedSegments`). */
  readonly paths: readonly string[];

  constructor(paths: readonly string[], targetRoot: string) {
    const one = paths.length === 1;
    super(
      `refusing to compile ${targetRoot}: ${one ? "a directory" : `${paths.length} directories`} ` +
        `on the way to the files this tool manages ${one ? "is a symlink" : "are symlinks"}, ` +
        `so anything written under ${one ? "it" : "them"} would land in the tree the link ` +
        "points into, and a later run would prune it there:\n" +
        `${paths.map((path) => `  ${path}`).join("\n")}\n` +
        `Replace ${one ? "it" : "each one"} with a real directory and compile again.`,
    );
    this.name = "SymlinkedDirectoryError";
    this.paths = paths;
  }
}

/**
 * What is at an output path, as far as this component cares.
 *
 * `symlink` is its own case rather than a `file` with no content because the two differ
 * twice over. A write replaces the link itself rather than following it (`replaceFile`),
 * and to the Check Engine there is nothing to diff against, since reading through the
 * link would compare the compiled output against whatever file it points at. A real
 * case, not a theoretical one: ADR-001 retired the `CLAUDE.md` symlink onto `AGENTS.md`
 * and repositories still carry it (module comment above).
 *
 * `obstructed` is a path holding something a run can neither replace nor remove, a
 * directory being the realistic case. Said before writing rather than discovered part
 * way through.
 */
type PathState =
  | { readonly kind: "absent" }
  | {
      readonly kind: "file";
      /** Decoded as UTF-8, for the Check Engine's text diff. */
      readonly content: string;
      /** Exactly what is on disk, which is what a comparison reads; the text when absent. */
      readonly bytes?: Buffer;
      /** Whether it is executable (`isExecutableMode`); absent means it is not. */
      readonly executable?: boolean;
    }
  | { readonly kind: "symlink" }
  | { readonly kind: "obstructed" };

/**
 * What a planned write would replace.
 *
 * Every state but `obstructed`, which never becomes a write: `planOutput` refuses the
 * whole run instead. Derived rather than spelled out again, so the two cannot drift
 * apart and a caller matching on `kind` is told by the compiler that three cases are
 * all of them.
 */
export type ExistingOutput = Exclude<PathState, { kind: "obstructed" }>;

/**
 * One file this run would write, and what is at that path now.
 *
 * The second half is here because `planOutput` has already read it to decide the write
 * was needed at all, and because a caller re-reading it (`src/check.ts`) would have to
 * decide the symlink question a second time, in a component that has no business
 * holding an opinion about it.
 */
export interface PlannedWrite {
  readonly file: OutputFile;
  readonly existing: ExistingOutput;
}

/** What a run would change, before any of it happens. */
export interface WritePlan {
  /**
   * Files whose content or executable bit on disk differs from what was compiled, or
   * that are absent.
   */
  writes: readonly PlannedWrite[];
  /**
   * Output paths already byte-identical on disk, and executable exactly when compiled so,
   * in the order they were given.
   */
  unchanged: readonly string[];
  /** Paths a previous run wrote that this one no longer produces (ADR-007). */
  deletes: readonly string[];
  /** The manifest this run would leave behind. */
  manifest: {
    /** As a message names it (`ManifestLocation.label`). */
    path: string;
    /** Where it is written. */
    file: string;
    content: string;
    /** False when the manifest on disk already says exactly this. */
    changed: boolean;
  };
}

/** What a run did change. */
export interface WriteResult {
  written: readonly string[];
  deleted: readonly string[];
  /**
   * Directories a deletion emptied and this run therefore removed, in the form output
   * paths are recorded in.
   *
   * Reported rather than predicted, which is the one place a compile says more than the
   * `--check` that precedes it. Whether a directory ends up empty depends on what is in
   * it at the moment the last file goes, so a plan could only answer it by simulating
   * the apply, and two implementations of one rule are what this project's own
   * conventions warn against. The verdict the two modes reach is identical either way,
   * since both read the same plan; only the narration differs, and it differs in the
   * safe direction, a run saying what it did rather than a check promising what it
   * would not do.
   */
  removedDirectories: readonly string[];
  unchanged: readonly string[];
  manifestChanged: boolean;
}

/**
 * Whether a path is a plain relative path that cannot climb out of where it is resolved.
 *
 * Manifest entries drive deletions, so an entry that escapes would let a hand-edited or
 * corrupted manifest remove a file anywhere on the machine. Output paths go through the
 * same check because they end up in the manifest. For a repository this is the whole
 * ownership question; for a machine target it is the check on the tail of a path below
 * a declared directory (`isOwnablePath`).
 */
function isTargetRelativePath(path: string): boolean {
  if (path === "" || path.startsWith("/") || path.includes("\\")) return false;
  return path
    .split("/")
    .every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

/**
 * Whether this target may own a file at `path`, which is the single place the "output
 * stays where the target declares it" assumption lives.
 *
 * A repository owns any plain path inside its root (FR-14). A machine target owns nothing
 * inside its root, which holds the machine source and no output, and every path it writes
 * lies in a provider directory that also holds that provider's settings and credentials
 * (ADR-003). So it owns exactly what it declares, and a corrupted manifest still cannot
 * reach anything else, `.codex/auth.json` and the provider directories themselves
 * included.
 *
 * A target declares two things, and the second is weaker than the first. Its rules files
 * are literal names (`externalOutputPaths`). Its skills, commands, subagents and the rules
 * files of a rules directory are one artifact per fragment, so those can only be declared
 * as the directories they live under (`externalOutputAreas`, AINST-12), and the tail below
 * a prefix goes through the same segment check as any path inside a repository, so no
 * `..` climbs back out of one. Both lists are closed: the first is literal in
 * `src/target.ts`, the second is derived there from the machine mapping's rows.
 */
function isOwnablePath(target: Target, path: string): boolean {
  if (target.scope === "repository") return isTargetRelativePath(path);
  if (externalOutputPaths(target).includes(path)) return true;

  return externalOutputAreas(target).some((area) => {
    if (!path.startsWith(`${area}/`)) return false;
    return isTargetRelativePath(path.slice(area.length + 1));
  });
}

/**
 * The directory holding `path`, or `""` for a path at the target root.
 *
 * The leaf is deliberately dropped before the symlink check runs over it: a symlink *at*
 * an output path is an ordinary case this component already handles, by replacing the
 * link rather than writing through it (`replaceFile`). It is a symlink above one that
 * cannot be handled, only refused.
 *
 * Exported beside `symlinkedSegments`, which is the only thing it is for. `src/init.ts`
 * feeds the same scan and had a byte-identical copy of this until the guard moved here.
 */
export function directoryOf(path: string): string {
  const cut = path.lastIndexOf("/");
  return cut === -1 ? "" : path.slice(0, cut);
}

/**
 * Serializes a manifest, recording the scope and the directories only for a machine
 * target.
 *
 * A manifest says which paths this tool owns, and `scope` says which mapping wrote it.
 * Absent means `repository`, which is what every manifest written before this field
 * existed meant, and it is why the field is written only for a machine target: a
 * repository's committed manifest is left byte-identical, so no repository sees a diff
 * from this alone. A repository run still checks it, which is what stops one pointed at
 * a source an earlier version kept its machine manifest in from pruning that output.
 *
 * `directories` is where each provider directory was when the machine manifest was
 * written. Its entries name a file by the directory it lies in, `.codex/AGENTS.md`, so
 * that a variable can move the directory without the manifest changing; the record of
 * where it was is what lets the next run notice that one did, before it takes a file in
 * the new place for its own (`readManifest`).
 */
function serializeManifest(paths: readonly string[], target: Target): string {
  const generated = [...paths].sort();
  const manifest =
    target.scope === "machine"
      ? {
          version: MANIFEST_VERSION,
          scope: target.scope,
          directories: Object.fromEntries(
            target.locations.providers.map((provider) => [
              provider.spec.defaultPath,
              provider.path,
            ]),
          ),
          generated,
        }
      : { version: MANIFEST_VERSION, generated };
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

/**
 * Refuses a machine manifest written while a provider directory was somewhere else.
 *
 * Every entry names a file by the directory it lies in, so after a variable has moved
 * one, the entries for it resolve into the new place: a file of the same name there would
 * be overwritten as this tool's own, and one it no longer produces would be deleted,
 * while what it really wrote stays in the old place unmanaged. That is FR-6's failure,
 * reached by a change of environment, so the run stops and names what moved.
 */
function checkRecordedDirectories(
  label: string,
  recorded: unknown,
  locations: MachineLocations,
): void {
  if (!isJsonObject(recorded)) {
    throw new ManifestError(
      label,
      "records no directories, so nothing says where the files it lists were written",
    );
  }
  for (const provider of locations.providers) {
    const was = (recorded as Record<string, unknown>)[provider.spec.defaultPath];
    if (typeof was !== "string") {
      throw new ManifestError(
        label,
        `records no location for ${provider.spec.defaultPath}, so nothing says where ` +
          "the files it lists there were written",
      );
    }
    if (samePath(was, provider.path)) continue;
    throw new ManifestError(label, movedDirectory(label, was, provider));
  }
}

function movedDirectory(label: string, was: string, provider: ResolvedDirectory): string {
  const variables = [provider.spec.variable, ...provider.spec.honours.map((h) => h.variable)];
  return (
    `records ${provider.spec.description} at ${was}, and this run finds it at ` +
    `${provider.path}${provider.source === undefined ? "" : ` (${provider.source})`}. ` +
    "Every file it lists there would be looked for in the new place, where one of the " +
    "same name belongs to somebody else.\n" +
    `Point ${variables.join(" or ")} back at ${was}. To move the directory for good, ` +
    `move the files the manifest lists under ${provider.spec.defaultPath}/ from ${was} ` +
    `to ${provider.path}, then change its location under "directories" in ${label}.`
  );
}

/**
 * The paths the previous run owns, or an empty set if there is no manifest yet.
 *
 * A missing manifest is not an error: a hand-created authoring area has never been
 * compiled, and its first run is the one that writes the file. It does mean every
 * output path that already exists is refused, which is the case ADR-008 has `init`
 * solve by seeding a manifest with the paths it migrated from.
 *
 * @throws {ManifestError} if a manifest exists but cannot be trusted.
 */
function readManifest(target: Target): Set<string> {
  const { file, label } = manifestOf(target);
  let raw: string;
  try {
    raw = readFileSync(file, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return new Set();
    // Anything else (a directory in its place, unreadable permissions) would
    // otherwise surface as a bare fs error naming neither the file nor why a compile
    // was reading it.
    throw new ManifestError(label, `could not be read (${code ?? "unknown"})`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new ManifestError(
      label,
      `is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (!isJsonObject(parsed)) {
    throw new ManifestError(label, "is not a JSON object");
  }

  const { version, scope, directories, generated } = parsed as {
    version?: unknown;
    scope?: unknown;
    directories?: unknown;
    generated?: unknown;
  };

  if (version !== MANIFEST_VERSION) {
    throw new ManifestError(
      label,
      `declares version ${JSON.stringify(version)}, and this build only ` +
        `understands ${MANIFEST_VERSION}`,
    );
  }

  // Before the entries, because a manifest of the other mapping can hold nothing an entry
  // check objects to: a source that an earlier version kept its machine manifest in has
  // entries like `rules/git.md`, which a repository run would own and prune. The scope is
  // the only thing that catches it, and it has to catch it here, before `deletes` is
  // worked out from those entries.
  const recorded = scope === undefined ? "repository" : scope;
  if (recorded !== "repository" && recorded !== "machine") {
    throw new ManifestError(
      label,
      `declares scope ${JSON.stringify(scope)}, which is neither "repository" ` +
        'nor "machine"',
    );
  }
  if (recorded !== target.scope) {
    throw new ManifestError(
      label,
      recorded === "machine"
        ? "was written by a machine-level compile, and this run was not given " +
            "--machine, so it would prune every file that compile produced. A " +
            "machine-level manifest has lived outside the machine source since " +
            "AINST-57, so this one is left from an earlier version: onboard the " +
            "machine again (docs/GUIDE.md, \"Compile your machine-level instructions\"), " +
            "then remove it."
        : "was written by a compile of a repository, so it cannot describe this " +
            "machine's output, and this run would prune the files it lists. Remove " +
            "it, or point AGENT_INSTRUCTIONS_STATE_DIR somewhere else.",
    );
  }
  if (target.scope === "machine") {
    checkRecordedDirectories(label, directories, target.locations);
  }

  if (!Array.isArray(generated)) {
    throw new ManifestError(label, "has no generated array");
  }

  const paths = new Set<string>();
  for (const entry of generated) {
    if (typeof entry !== "string" || !isOwnablePath(target, entry)) {
      throw new ManifestError(
        label,
        `lists ${JSON.stringify(entry)}, which is not a path this target writes`,
      );
    }
    paths.add(entry);
  }
  return paths;
}

/**
 * Writes a manifest claiming `ownedPaths`, for a target this tool has never compiled.
 *
 * The one caller is `init` (`src/init.ts`), which migrates a target's existing files
 * into fragments and leaves the originals in place, so those paths are this tool's own
 * output from that moment on and the first compile must not refuse them (ADR-007, as
 * amended 2026-09-03). A machine target also claims the global rules files of the other
 * providers that already exist and hold nothing, which the same guard would otherwise
 * refuse (ADR-003). Kept here rather than in `init.ts` so the manifest's shape and its version
 * field stay knowledge of the one component ADR-007 assigns them to.
 *
 * @throws {Error} if a path is one this target may not write. That is a wiring
 *   mistake in the caller rather than something the user did, so it is loud.
 */
export function writeSeedManifest(
  target: Target,
  ownedPaths: readonly string[],
): void {
  for (const path of ownedPaths) {
    if (!isOwnablePath(target, path)) {
      throw new Error(
        `${path} is not a path this target writes, so the manifest cannot claim it`,
      );
    }
  }
  replaceManifest(manifestOf(target).file, serializeManifest(ownedPaths, target));
}

/**
 * What is on disk at an output path, and whether it can be compared at all.
 *
 * A symlink is reported as present with no content, so it counts as existing for the
 * conflict guard and never as unchanged for the idempotency check. Reading through
 * one would compare against the link's target rather than the path being written, and
 * writing through one would silently modify that target instead: a `CLAUDE.md` still
 * symlinked onto `AGENTS.md`, the shape ADR-001 retired and existing repositories may
 * still carry, would overwrite `AGENTS.md` while "writing CLAUDE.md".
 */
function inspect(absolutePath: string): PathState {
  let stats;
  try {
    stats = lstatSync(absolutePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { kind: "absent" };
    }
    throw error;
  }

  if (stats.isSymbolicLink()) return { kind: "symlink" };
  if (!stats.isFile()) return { kind: "obstructed" };
  const bytes = readFileSync(absolutePath);
  return {
    kind: "file",
    content: bytes.toString("utf8"),
    bytes,
    executable: isExecutableMode(stats.mode),
  };
}

/**
 * Every directory on the way to `path` that is a symlink, as a message names it.
 *
 * Checking the last segment alone is not enough, and the difference is what a plain
 * `lstat` hides: it does not follow the path it is given, but it does follow everything
 * above it, so a symlinked `.claude` reports its `rules` child as an ordinary directory.
 * The files behind such a link would be written there, the manifest would claim this
 * target's paths for them, and a later prune would delete them where they really live,
 * outside the target (ADR-008, FR-6).
 *
 * Lives here rather than in `src/init.ts`, which is where it was written and was for a
 * while its only caller. Every reason it exists applies at least as much to a compile:
 * `init` reads and claims, while this component writes and deletes, and AINST-12 made it
 * create and remove whole directory trees rather than leaf files. Every other guard in
 * this module compares path strings, and one symlink defeats all of them at once, so
 * this is the one that has to touch the disk.
 *
 * Stops naming further segments once one is a link, since every deeper answer is then
 * about the tree the link points into rather than about this target.
 *
 * Where the walk starts is the one difference between the scopes. A repository's starts
 * below its root, which is how the target is reached and may itself be a link. A machine
 * target's starts at the provider directory, which is checked too: a symlinked
 * `~/.gemini` on a dotfiles-managed machine would otherwise have this tool claim, write
 * and later prune a file living in another tree entirely. Where no variable named the
 * directory, so that it lies at its default under the home, the segments between the two
 * are checked as well, and a symlinked `~/.config` is refused as it always was; the home
 * itself is not, being how every default is reached. A directory a variable names is
 * checked from itself down, since its parents are how somebody chose to reach it.
 */
export function symlinkedSegments(target: Target, path: string): string[] {
  if (path === "") return [];
  if (target.scope === "repository") {
    const segments = path.split("/");
    for (let depth = 1; depth <= segments.length; depth += 1) {
      const prefix = segments.slice(0, depth).join("/");
      if (inspect(absolute(target.root, prefix)).kind === "symlink") return [prefix];
    }
    return [];
  }

  // A path in no provider directory is one this target does not own, which the ownership
  // check refuses right after this scan, naming it; there is nothing on disk to look at.
  const found = providerOf(target, path);
  if (found === undefined) return [];
  const below = found.rest === "" ? [] : found.rest.split("/");
  return firstLink([
    ...directoryChain(target.locations.home, found.directory),
    ...below.map((_, index) => absolute(found.directory.path, below.slice(0, index + 1).join("/"))),
  ]);
}

/**
 * The machine manifest's directory, checked the way `symlinkedSegments` checks a provider
 * directory: the manifest is written there, so a link would put it, and the record of
 * every file this tool owns on the machine, into another tree.
 */
export function symlinkedStateDirectory(target: Target): string[] {
  if (target.scope === "repository") return [];
  return firstLink(directoryChain(target.locations.home, target.locations.state));
}

/**
 * A directory and, where no variable named it and it lies at its default under the home,
 * the segments between the two.
 */
function directoryChain(home: string, directory: ResolvedDirectory): string[] {
  if (directory.source !== undefined) return [directory.path];
  const segments = directory.spec.defaultPath.split("/");
  return segments.map((_, index) => join(home, ...segments.slice(0, index + 1)));
}

function firstLink(paths: readonly string[]): string[] {
  const linked = paths.find((path) => inspect(path).kind === "symlink");
  return linked === undefined ? [] : [linked];
}

/**
 * Puts `content` at `absolutePath`, creating the directories above it.
 *
 * The existing file is removed rather than written over. `writeFileSync` follows a
 * symlink and would modify whatever it points at instead of the path being written,
 * and every path that reaches here is one this tool owns, so replacing it outright is
 * always what is meant.
 *
 * The removal is also what makes the mode take effect, since `writeFileSync` applies it
 * only to a file it creates. Both modes are reduced by the umask, which is exactly what a
 * git checkout writes for the same bit, so a compiled file and a checked-out one agree.
 */
function replaceFile(absolutePath: string, file: OutputFile): void {
  mkdirSync(dirname(absolutePath), { recursive: true });
  rmSync(absolutePath, { force: true });
  writeFileSync(absolutePath, file.content, {
    mode: file.executable === true ? 0o777 : 0o666,
  });
}

/**
 * Puts a manifest in place in one step: written beside its destination, then renamed over
 * it, so a run killed in between leaves the previous manifest rather than none.
 *
 * Only the manifest gets this. Every other file is output a later run rewrites anyway, and
 * the interruption the module comment describes is recovered from by name. A lost
 * manifest is different: the next run would refuse every file this tool wrote, and the
 * machine manifest lives outside any repository, so no checkout can restore it.
 */
function replaceManifest(absolutePath: string, content: string): void {
  mkdirSync(dirname(absolutePath), { recursive: true });
  const staged = `${absolutePath}.tmp`;
  writeFileSync(staged, content);
  renameSync(staged, absolutePath);
}

/**
 * Whether a file on disk already holds exactly this content, compared as bytes.
 *
 * Bytes rather than text because a resource file may not be text at all (ADR-010), and
 * because decoding first would let two different byte sequences that both fail to decode
 * compare equal as the same replacement characters.
 *
 * Exported, with `holdsMode`, for the Check Engine (`src/check.ts`), which has to say
 * which of the two a write is for and must not decide it differently from the plan.
 */
export function holds(
  found: { content: string; bytes?: Buffer },
  content: OutputContent,
): boolean {
  return (found.bytes ?? Buffer.from(found.content, "utf8")).equals(
    typeof content === "string" ? Buffer.from(content, "utf8") : Buffer.from(content),
  );
}

/** Whether a file on disk is executable exactly when the compiled one would be (ADR-010). */
export function holdsMode(found: { executable?: boolean }, file: OutputFile): boolean {
  return (found.executable === true) === (file.executable === true);
}

/**
 * Removes the directories a delete just emptied, walking up from the pruned `path`.
 *
 * A skill is a directory holding one file (`src/capability-compiler.ts`), so pruning it
 * leaves an empty `<name>/` behind. Git does not track an empty directory, which is why
 * this could not come up while only rules were compiled: nothing in `git status` would
 * ever have shown it. The filesystem keeps it, though, and so does the machine-level
 * target, where the output is not in a repository at all and an abandoned
 * `~/.claude/skills/old/` is a directory a provider still scans.
 *
 * The walk climbs the recorded path, not the disk, and stops at the first directory that
 * still holds something, and at the first one this target may not own, which is the same
 * question `isOwnablePath` already answers and so is asked of it rather than answered
 * again. That keeps a repository's own root, and each declared machine-level area itself
 * (`~/.agents/skills` or `~/.claude/rules`, not what is inside it), out of reach, and with
 * them every provider directory.
 *
 * **Inside the root, emptiness is the only thing that stops it, not ownership.** A
 * repository's `.claude/skills` and `.claude` are both target-relative and so both
 * ownable, so a run that prunes a repository's last skill does remove `.claude/skills`
 * and then `.claude`, if that directory holds nothing else by then. That is symmetric
 * with having created both, and anything at all in the way (a `settings.json`, a rules
 * file, a commands directory) ends the walk one level below. The machine-level areas are
 * where ownership does the stopping, because there the parent is not ownable.
 *
 * **This is the one destructive act in this component the manifest does not gate**, and
 * that is worth being explicit about, since ADR-007's rule reads as an absolute.
 * Emptiness stands in for ownership here; ADR-007's amendment of 2026-09-21 records why
 * that was decided, and what the decision costs.
 *
 * Returns what it removed, so a run can say so. `--check` still names only the file it
 * would prune, because whether a directory ends up empty depends on the state at the
 * moment the last file goes; the reasoning for reporting rather than predicting is on
 * `WriteResult.removedDirectories`.
 */
function removeEmptyAncestors(target: Target, path: string): string[] {
  const removed: string[] = [];
  let current = posix.dirname(path);

  while (current !== "." && isOwnablePath(target, current)) {
    try {
      const absolutePath = locate(target, current);
      if (readdirSync(absolutePath).length > 0) return removed;
      rmdirSync(absolutePath);
    } catch {
      // Already gone, not a directory, or not removable. Either way there is nothing
      // left to tidy here, and a failed tidy-up is not a reason to fail a run whose
      // writes and deletions have all succeeded.
      return removed;
    }
    removed.push(current);
    current = posix.dirname(current);
  }
  return removed;
}

/**
 * Works out what writing `files` into `targetRoot` would change, touching nothing.
 *
 * Separate from applying it so the Check Engine (`src/check.ts`) can diff a target
 * without writing to it, using the same code the write path runs rather than a second
 * implementation of it. That is why a plan carries what each write would replace as
 * well as what it would put there.
 *
 * @throws {ManifestError} if the existing manifest cannot be trusted.
 * @throws {OutputConflictError} if any output path holds content this tool does not own.
 * @throws {ObstructedPathError} if a path the manifest lists is a directory rather than a
 *   file, which a run can neither replace nor remove.
 */
export function planOutput(
  target: Target,
  files: readonly OutputFile[],
): WritePlan {
  // The manifest's own directory first, since the record of what this tool owns is read
  // from there and written back to it.
  const linkedState = symlinkedStateDirectory(target);
  if (linkedState.length > 0) {
    throw new SymlinkedDirectoryError(linkedState, target.root);
  }
  const owned = readManifest(target);

  // Before anything else, because a symlink above any of these makes every ownership
  // answer below it an answer about another tree. Both sets are checked: the files this
  // run would write, and the ones the manifest says it may delete.
  // Deduplicated before the scan rather than after it. Every output path and every
  // manifest entry shares a handful of directories, so scanning per path walked
  // `.claude` and `.agents` once per file and made the syscall count grow with the
  // number of fragments rather than with the number of directories (NFR-5).
  const directories = [
    ...new Set(
      [...files.map((file) => file.path), ...owned].map(directoryOf),
    ),
  ];
  const linked = [
    ...new Set(
      directories.flatMap((path) => symlinkedSegments(target, path)),
    ),
  ].sort();
  if (linked.length > 0) {
    throw new SymlinkedDirectoryError(linked, target.root);
  }

  const writes: PlannedWrite[] = [];
  const unchanged: string[] = [];
  const conflicts: OutputConflict[] = [];
  const obstructed: string[] = [];
  const produced = new Set<string>();

  for (const file of files) {
    if (!isOwnablePath(target, file.path)) {
      throw new Error(
        `${file.path} is not a path this target writes, so it cannot be written`,
      );
    }
    if (target.scope === "repository" && file.path === MANIFEST_PATH) {
      throw new Error(
        `${MANIFEST_PATH} is this tool's own tracking state, so a compiler may ` +
          "not produce a file there",
      );
    }
    // No mapping produces one today: the path families are pairwise disjoint and the
    // loader already refuses two fragments of one kind sharing a name. It is
    // asserted anyway because this is the only place the whole output set is visible at
    // once, and because AINST-13 is the first design where two kinds are meant to reach
    // one artifact (FR-11). Silently writing one file twice would make that a defect
    // nothing reports rather than one that stops the run.
    if (produced.has(file.path)) {
      throw new Error(
        `two output files were produced at ${file.path}, so one would silently ` +
          "overwrite the other",
      );
    }
    produced.add(file.path);

    const found = inspect(locate(target, file.path));
    if (found.kind !== "absent" && !owned.has(file.path)) {
      // The key is omitted rather than set to undefined, so a caller comparing a
      // conflict for an entry file against `{ path }` sees the shape the interface
      // declares.
      conflicts.push(
        file.sourcePath === undefined
          ? { path: file.path }
          : { path: file.path, sourcePath: file.sourcePath },
      );
      continue;
    }
    if (found.kind === "obstructed") {
      obstructed.push(file.path);
      continue;
    }
    // The bit counts as much as the bytes: a script resource that lost it fails when it
    // is run, while its content looks perfect (ADR-010).
    if (found.kind === "file" && holds(found, file.content) && holdsMode(found, file)) {
      unchanged.push(file.path);
      continue;
    }
    // The `obstructed` case is gone by here, so `found` is an `ExistingOutput` and the
    // plan can say what this write would replace without a second look at the disk.
    writes.push({ file, existing: found });
  }

  // Conflicts first: an unlisted file is the case FR-6 is about, and reporting it
  // ahead of a directory in the way keeps the commoner message the one seen.
  const manifest = manifestOf(target);
  const display = (path: string) => displayPath(target, path);
  if (conflicts.length > 0) {
    throw new OutputConflictError(conflicts, manifest.label, display);
  }

  // Sorted so a run's report, and the order files are removed in, do not depend on
  // the manifest's own iteration order.
  const deletes = [...owned].filter((path) => !produced.has(path)).sort();

  for (const path of deletes) {
    if (inspect(locate(target, path)).kind === "obstructed") {
      obstructed.push(path);
    }
  }
  if (obstructed.length > 0) {
    throw new ObstructedPathError(obstructed, manifest.label, display);
  }

  const content = serializeManifest([...produced], target);
  const onDisk = inspect(manifest.file);

  return {
    writes,
    unchanged,
    deletes,
    manifest: {
      path: manifest.label,
      file: manifest.file,
      content,
      // Anything other than a plain file holding exactly this text has to be written:
      // a missing manifest, and a symlinked one, both count as changed.
      changed: onDisk.kind !== "file" || !holds(onDisk, content),
    },
  };
}

/** Whether a plan would touch the target at all. */
export function hasChanges(plan: WritePlan): boolean {
  return (
    plan.writes.length > 0 || plan.deletes.length > 0 || plan.manifest.changed
  );
}

/**
 * Writes `files` into `targetRoot`, removes what a previous run left behind, and
 * records the result in the manifest.
 *
 * Only files whose content or executable bit actually differs are written, so a second
 * run against an unchanged authoring area leaves every mtime alone (FR-5). The manifest
 * is held to the same rule and is written last (see the module comment on interruption).
 *
 * A path the manifest already lists is overwritten without comment even if someone
 * hand-edited it. Noticing that is `--check`'s job (`src/check.ts`, ADR-007), not this
 * one's.
 *
 * @throws {ManifestError} if the existing manifest cannot be trusted.
 * @throws {OutputConflictError} if any output path holds content this tool does not
 *   own. Nothing is written in that case.
 */
export function writeOutput(
  target: Target,
  files: readonly OutputFile[],
): WriteResult {
  return applyPlan(target, planOutput(target, files));
}

/**
 * Carries out a plan `planOutput` produced.
 *
 * Split from `writeOutput` so a caller can tell the two phases apart. Everything
 * `planOutput` raises happens with the target untouched, while a failure here can
 * leave part of the output on disk, and a caller reporting both as one thing tells
 * the user to clean up after a run that wrote nothing (`src/cli.ts`).
 */
export function applyPlan(target: Target, plan: WritePlan): WriteResult {
  // Before the first output, so a manifest directory that cannot be created, a read-only
  // state directory above all, stops the run while nothing has been written yet.
  if (plan.manifest.changed) mkdirSync(dirname(plan.manifest.file), { recursive: true });
  for (const { file } of plan.writes) {
    replaceFile(locate(target, file.path), file);
  }

  const removedDirectories: string[] = [];
  for (const path of plan.deletes) {
    // `force` covers the file somebody already removed by hand, which is drift this
    // run is fixing rather than a reason to stop.
    rmSync(locate(target, path), { force: true });
    removedDirectories.push(...removeEmptyAncestors(target, path));
  }
  // Not sorted: this is the order they were removed in, deepest first, and `deletes` is
  // already sorted so the whole sequence is deterministic. Sorting would print a parent
  // above the child whose removal made it empty, which is the reverse of what happened.

  if (plan.manifest.changed) {
    replaceManifest(plan.manifest.file, plan.manifest.content);
  }

  return {
    written: plan.writes.map((write) => write.file.path),
    deleted: plan.deletes,
    removedDirectories,
    unchanged: plan.unchanged,
    manifestChanged: plan.manifest.changed,
  };
}
