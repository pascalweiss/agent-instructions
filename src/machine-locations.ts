import { realpathSync } from "node:fs";
import { userInfo } from "node:os";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";

import {
  MACHINE_ROOT_VARIABLE,
  PROVIDER_DIRECTORIES,
  STATE_DIRECTORY,
  type DirectorySpec,
} from "./global-locations.ts";

/**
 * Where a machine-level run's directories are on this machine, and which runs may write
 * them (ADR-003, FR-26, FR-27).
 *
 * The machine source is a repository of its own, and every directory a machine-level run
 * writes is an output that lives outside it: the five provider directories and the one
 * holding the machine manifest. Each is found the same way, through this tool's own
 * variable, then the CLI's own variables for it, then the default under the home
 * directory (`src/global-locations.ts`). Resolved once per run from the environment the
 * CLI was handed, never from `process.env` directly, so a test states its whole
 * environment and inherits nothing from the shell that ran it.
 *
 * **Live** is a different question from where a run writes: it is every place the CLI
 * itself reads a directory from in some ordinary environment of this machine, the default
 * and each of its own variables that is set. A run that sends its output to a scratch home
 * still knows where the live directories are, which is what lets it refuse to touch them.
 * The defaults count under the account's own home as well as under `HOME`, since a run
 * with `HOME` pointed at a scratch home still runs on a machine whose CLIs read the real
 * one.
 */

/** The environment a run resolves its directories from. */
export type Environment = Readonly<Record<string, string | undefined>>;

/** One directory, resolved for this run. */
export interface ResolvedDirectory {
  readonly spec: DirectorySpec;
  /** Where this run reads and writes it. */
  readonly path: string;
  /** The variable that decided `path`, or undefined where it is the default. */
  readonly source: string | undefined;
  /** Every place the CLI itself reads it from: the default, then each variable of its own that is set. */
  readonly live: readonly string[];
}

/** Everything a machine-level run needs to know about where it may write. */
export interface MachineLocations {
  /** The home directory every default lies under. */
  readonly home: string;
  /** The five provider directories, in `PROVIDER_DIRECTORIES` order. */
  readonly providers: readonly ResolvedDirectory[];
  /** Where the machine manifest lives. */
  readonly state: ResolvedDirectory;
  /** The machine source's main checkout, when `AGENT_INSTRUCTIONS_MACHINE_ROOT` names one. */
  readonly configuredRoot: string | undefined;
}

/** A problem with the environment itself, said before any directory is looked at. */
export interface LocationProblem {
  readonly problem: string;
}

/**
 * The value of a variable this tool reads, or undefined when it is unset or empty.
 *
 * Empty counts as unset, because an empty value is how a variable is usually cleared in a
 * shell, and `resolve("")` is the current directory: a cleared variable would otherwise
 * move a provider directory to wherever the command happened to be run. A relative value
 * is refused rather than resolved for the same reason, so it is collected as a problem.
 */
function readSetting(
  env: Environment,
  name: string,
  problems: string[],
): string | undefined {
  const value = env[name];
  if (value === undefined || value === "") return undefined;
  if (!isAbsolute(value)) {
    problems.push(`${name} is "${value}", which is not an absolute path.`);
    return undefined;
  }
  return resolve(value);
}

function resolveDirectory(
  spec: DirectorySpec,
  env: Environment,
  home: string,
  accountHome: string | null,
  problems: string[],
): ResolvedDirectory {
  const defaultUnder = (base: string) => join(base, ...spec.defaultPath.split("/"));
  const fallback = defaultUnder(home);
  const honoured = spec.honours.flatMap(({ variable, below }) => {
    const value = readSetting(env, variable, problems);
    if (value === undefined) return [];
    return [{ variable, path: below === undefined ? value : join(value, below) }];
  });
  const own = readSetting(env, spec.variable, problems);
  const cli = honoured[0];
  return {
    spec,
    path: own ?? cli?.path ?? fallback,
    source: own !== undefined ? spec.variable : cli?.variable,
    live: [
      fallback,
      ...honoured.map(({ path }) => path),
      ...(accountHome === null || accountHome === home ? [] : [defaultUnder(accountHome)]),
    ],
  };
}

/**
 * The account's own home directory, which `HOME` does not change, or null where the
 * system has none to give (a container user without a passwd entry).
 */
function accountHomeDirectory(): string | null {
  try {
    const { homedir } = userInfo();
    return isAbsolute(homedir) ? resolve(homedir) : null;
  } catch {
    return null;
  }
}

/**
 * Resolves every directory a machine-level run uses, or says why it cannot.
 *
 * `HOME` is required and read from `env` like every other variable: it is where every
 * default lies, and a run that silently fell back to the account's real home would reach
 * the live directories from a test that meant to stay in a scratch one. The account's home
 * only adds live places, so it can make a run refuse and never moves where one writes; a
 * test passes it explicitly, or `null` for none, to state everything its result depends
 * on.
 */
export function resolveMachineLocations(
  env: Environment,
  accountHome: string | null = accountHomeDirectory(),
): MachineLocations | LocationProblem {
  const problems: string[] = [];
  const home = readSetting(env, "HOME", problems);
  if (home === undefined && problems.length === 0) {
    problems.push("HOME is not set, and every default location lies under it.");
  }
  const configuredRoot = readSetting(env, MACHINE_ROOT_VARIABLE, problems);
  const providers = PROVIDER_DIRECTORIES.map((spec) =>
    resolveDirectory(spec, env, home ?? "/", accountHome, problems),
  );
  const state = resolveDirectory(STATE_DIRECTORY, env, home ?? "/", accountHome, problems);
  if (problems.length > 0) {
    return {
      problem:
        "the machine-level directories cannot be resolved:\n" +
        problems.map((problem) => `  ${problem}`).join("\n"),
    };
  }
  return { home: home ?? "/", providers, state, configuredRoot };
}

/** Every directory a machine-level run writes, the manifest's included. */
export function writtenDirectories(
  locations: MachineLocations,
): readonly ResolvedDirectory[] {
  return [...locations.providers, locations.state];
}

/**
 * A path as the filesystem sees it, for comparing two paths that may be written
 * differently.
 *
 * The nearest existing ancestor is resolved through its symlinks and the rest appended,
 * so a directory that does not exist yet still compares correctly against one reached
 * through a link (`/tmp` and `/private/tmp` on macOS). The native `realpath` also gives an
 * existing path the case it has on disk, so `~/.Claude` and `~/.claude` agree wherever the
 * directory exists and the filesystem ignores case; only a part that does not exist yet
 * keeps the case it was written in (`overlapRelation` deals with that).
 */
function canonical(path: string): string {
  const rest: string[] = [];
  let current = resolve(path);
  for (;;) {
    let real: string | undefined;
    try {
      real = realpathSync.native(current);
    } catch {
      real = undefined;
    }
    if (real !== undefined) return join(real, ...rest);
    const parent = dirname(current);
    if (parent === current) return resolve(path);
    rest.unshift(basename(current));
    current = parent;
  }
}

function fold(path: string): string {
  return process.platform === "darwin" || process.platform === "win32"
    ? path.toLowerCase()
    : path;
}

type Relation = "same" | "inside" | "contains" | undefined;

/** How canonical `left` lies relative to canonical `right`. */
function relate(left: string, right: string): Relation {
  if (left === right) return "same";
  const under = (child: string, parent: string) =>
    child.startsWith(parent.endsWith(sep) ? parent : `${parent}${sep}`);
  if (under(left, right)) return "inside";
  if (under(right, left)) return "contains";
  return undefined;
}

/**
 * How `a` lies relative to `b`, for a question whose answer refuses a run: two places
 * that are, hold or lie in one another.
 *
 * Folded on the two platforms whose default filesystems ignore case, so a directory not
 * created yet and spelled in another case than a live one still counts as that one. That
 * errs towards calling two paths one, which is the safe direction here: a wrong answer is
 * a refusal, never a write into a live directory. The Package Reader asks it of every
 * declared package, against the source and every directory a run writes (ADR-013).
 */
export function overlapRelation(a: string, b: string): Relation {
  return relate(fold(canonical(a)), fold(canonical(b)));
}

/**
 * Whether two paths are one directory, for a question whose yes grants something: that a
 * root is the configured main checkout, or that a directory is where the manifest says it
 * was.
 *
 * Not folded, unlike `overlapRelation`. Folding errs towards "same", which here is the
 * unsafe direction: on a case-sensitive volume `Src` and `src` are two checkouts, and a
 * worktree at one would be let write as the other. An existing path already has its
 * on-disk case (`canonical`), so the only cost is a refusal where a variable spells a
 * directory that does not exist yet in another case.
 */
export function samePath(a: string, b: string): boolean {
  return canonical(a) === canonical(b);
}

/** What put a directory where it is, for a message. */
function origin(directory: ResolvedDirectory): string {
  return directory.source === undefined ? "its default" : `from ${directory.source}`;
}

/** A directory as a sentence names it: what it is, then where and why. */
function described(directory: ResolvedDirectory): string {
  return `${directory.spec.description} (${directory.path}, ${origin(directory)})`;
}

/** A directory as a list names it: where it is first, so the paths line up. */
function listed(directory: ResolvedDirectory): string {
  return `${directory.path} (${directory.spec.description}, ${origin(directory)})`;
}

/** Every variable that moves a directory, for a message telling somebody to set them. */
function variablesOf(directory: ResolvedDirectory): string {
  return [directory.spec.variable, ...directory.spec.honours.map((h) => h.variable)].join(
    " or ",
  );
}

/**
 * Why this root cannot be a machine-level source here, or undefined when it can.
 *
 * Asked of every machine-level run, `--check` included, since each of these is a
 * mistake in where things are rather than a question of what may be written. In order:
 * two directories the run writes that are one (two of its files could then be the same
 * file); a root, or the configured root, that is a directory the run writes, lies inside
 * one or holds one, which covers the shape this tool used before AINST-57, `~/.claude`
 * as its own source, and keeps every output outside the source it was compiled from.
 */
export function machineRootProblem(
  root: string,
  locations: MachineLocations,
): string | undefined {
  const written = writtenDirectories(locations);
  for (const [index, first] of written.entries()) {
    for (const second of written.slice(index + 1)) {
      const found = overlapRelation(first.path, second.path);
      if (found === undefined) continue;
      return (
        `${described(first)} and ${described(second)} ` +
        `${found === "same" ? "are the same directory" : "lie one inside the other"}, ` +
        "so two of the files a machine-level compile writes could be one file.\n" +
        `Point ${variablesOf(first)} and ${variablesOf(second)} at separate directories.`
      );
    }
  }

  const roots = [
    { path: root, label: root },
    ...(locations.configuredRoot === undefined
      ? []
      : [
          {
            path: locations.configuredRoot,
            label: `${locations.configuredRoot}, which ${MACHINE_ROOT_VARIABLE} names,`,
          },
        ]),
  ];
  for (const { path, label } of roots) {
    for (const directory of written) {
      // Where it is written now and every place a CLI reads it from: a source inside the
      // live Claude Code directory is the old shape even while a variable sends this run's
      // output elsewhere.
      for (const place of [directory.path, ...directory.live]) {
        const found = overlapRelation(path, place);
        if (found === undefined) continue;
        const where =
          place === directory.path
            ? described(directory)
            : `${directory.spec.description} as a CLI reads it (${place})`;
        if (found === "contains") {
          return (
            `${label} holds ${where}, so a machine-level compile from it would write ` +
            "inside its own source.\n" +
            "The machine-level source is a repository outside every directory a compile " +
            `writes (ADR-003). Keep it there, or point ${variablesOf(directory)} elsewhere.`
          );
        }
        return (
          (found === "same"
            ? place === directory.path
              ? `${label} is ${directory.spec.description} (${origin(directory)}), `
              : `${label} is ${where}, `
            : `${label} is inside ${where}, `) +
          "which a machine-level compile writes into, so it cannot be its source.\n" +
          "The machine-level source is a repository of its own, outside every provider " +
          "directory, with its authoring area at its root (ADR-003). Onboard one with " +
          "`agent-instructions init --machine <repository>`, which migrates what Claude " +
          "Code's directory holds into it, and compile that."
        );
      }
    }
  }
  return undefined;
}

/**
 * Why this run may not write here, or undefined when it may (FR-27).
 *
 * Asked of every run that writes, `compile` without `--check` and `init --machine`, and of
 * no other. The configured main checkout may write wherever the variables point. Any other
 * root may write only where no directory it would write is, holds or lies inside a live
 * one, any provider's, so `AGENT_INSTRUCTIONS_CODEX_DIR` pointed at the live Claude Code
 * directory is refused as surely as the default Codex directory is. That leaves a scratch
 * home, which is how a worktree's change is tried out without touching the machine.
 */
export function liveWriteProblem(
  root: string,
  locations: MachineLocations,
  command: "init" | "compile" = "compile",
): string | undefined {
  const configured = locations.configuredRoot;
  if (configured !== undefined && samePath(root, configured)) return undefined;

  const live = writtenDirectories(locations).flatMap((directory) => directory.live);
  const touching = writtenDirectories(locations).filter((directory) =>
    live.some((place) => overlapRelation(directory.path, place) !== undefined),
  );
  if (touching.length === 0) return undefined;

  const all = writtenDirectories(locations)
    .map((directory) => directory.spec.variable)
    .join(", ");
  return [
    configured === undefined
      ? `${root} may not write into the directories the CLIs read on this machine, ` +
        `because ${MACHINE_ROOT_VARIABLE} is not set:`
      : `${root} is not the machine source this machine is configured with, ` +
        `${configured} (${MACHINE_ROOT_VARIABLE}), and a run from it would write ` +
        "into the directories the CLIs read on this machine:",
    ...touching.map((directory) => `  ${listed(directory)}`),
    "Only the main checkout of the machine source writes those (ADR-003).",
    configured === undefined
      ? `${MACHINE_ROOT_VARIABLE} has no default, so a live machine-level compile needs ` +
        "it set to that checkout. If this is it, set the variable in your shell's " +
        "profile and open a new shell:\n" +
        `  export ${MACHINE_ROOT_VARIABLE}="${resolve(root)}"`
      : `Compile from ${configured} instead, or change ${MACHINE_ROOT_VARIABLE} if this ` +
        "is the main checkout now.",
    `To try this root without touching the live directories, point every one of ${all} ` +
      "at a scratch home." +
      // Only a compile has a check to offer; an init has nothing compiled to compare yet.
      (command === "compile"
        ? ` To see what it would change here, run:\n  agent-instructions compile --check --machine ${root}`
        : ""),
  ].join("\n");
}

/**
 * Why this root cannot be compiled or onboarded as a repository, or undefined when it can.
 *
 * Two mistakes, both of a missing `--machine`. A provider directory or the manifest's is
 * an output, and compiled as a repository it would receive an `AGENTS.md` and a manifest
 * of its own. The configured machine source compiled as a repository would get the
 * repository's files written into it and onboard nothing. Only the configured root can
 * be recognized: a worktree of it carries nothing that says it is one.
 */
export function repositoryRootProblem(
  root: string,
  locations: MachineLocations,
): string | undefined {
  for (const directory of writtenDirectories(locations)) {
    const places = [directory.path, ...directory.live];
    if (!places.some((place) => samePath(root, place))) continue;
    return (
      `${root} is ${directory.spec.description}, which the machine-level compile ` +
      "writes into, not a repository (ADR-003). A repository is compiled where it is " +
      "checked out; the machine-level instructions are compiled from their own source " +
      "with --machine."
    );
  }
  const configured = locations.configuredRoot;
  if (configured !== undefined && samePath(root, configured)) {
    return (
      `${root} is the machine source this machine is configured with ` +
      `(${MACHINE_ROOT_VARIABLE}), and without --machine it would be compiled as a ` +
      "repository, its output written into it.\nAdd --machine."
    );
  }
  return undefined;
}
