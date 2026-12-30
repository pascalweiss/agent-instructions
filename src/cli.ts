import { statSync } from "node:fs";
import { parseArgs } from "node:util";

import { describeDrift } from "./check.ts";
import {
  AuthoringProblemsError,
  compileTarget,
  COMPILED_KINDS,
  RequiredLimitError,
  type CompiledTarget,
} from "./compile.ts";
import { DEFAULT_RULE_NAME } from "./default-rule.ts";
import { MissingAuthoringAreaError } from "./fragments.ts";
import { initTarget, InitRefusedError } from "./init.ts";
import {
  liveWriteProblem,
  machineRootProblem,
  repositoryRootProblem,
  resolveMachineLocations,
  samePath,
  type Environment,
} from "./machine-locations.ts";
import { onboardingShape } from "./onboarding-shape.ts";
import { errnoOf } from "./presence.ts";
import {
  applyPlan,
  ManifestError,
  ObstructedPathError,
  OutputConflictError,
  planOutput,
  SymlinkedDirectoryError,
  type WritePlan,
} from "./output-writer.ts";
import { PackageProblemsError } from "./package-reader.ts";
import { AGENTS_FILE } from "./rule-compiler.ts";
import { SettingsProblemError } from "./settings.ts";
import {
  displayPath,
  machineTarget,
  repositoryTarget,
  type Target,
} from "./target.ts";
import { readPackageVersion } from "./version.ts";

/**
 * Where the CLI writes its output. Passed in rather than reached for directly, so a
 * test can run the CLI in-process and assert on what it printed.
 */
export interface CliStreams {
  out: (line: string) => void;
  err: (line: string) => void;
}

export const USAGE = [
  "Usage: agent-instructions <command> [options] <path>",
  "",
  "Commands:",
  "  compile <path>  Compile the authoring area of the target at <path>",
  "  init <path>     Migrate the existing instruction files of <path> into an",
  "                  authoring area, once, before the first compile; a",
  "                  repository also gets the default rule (ADR-012)",
  "",
  "Options:",
  "      --machine   Treat <path> as the machine-level source rather than as a",
  "                  repository, and write each CLI's own machine-level files",
  "                  outside it, into ~/.claude, ~/.codex, ~/.gemini,",
  "                  ~/.config/opencode and ~/.agents, each movable by a variable;",
  "                  only the checkout AGENT_INSTRUCTIONS_MACHINE_ROOT names writes",
  "                  them (ADR-003, docs/GUIDE.md)",
  "      --check     compile only: report what a compile would change and exit",
  "                  non-zero if anything would, writing nothing (ADR-004)",
  "  -v, --version   Print the version and exit",
  "  -h, --help      Print this help and exit",
].join("\n");

/** The commands that take exactly one target path, which is both of them. */
const COMMANDS = ["compile", "init"] as const;

type Command = (typeof COMMANDS)[number];

function isCommand(value: string): value is Command {
  return (COMMANDS as readonly string[]).includes(value);
}

/**
 * Every failure the pipeline raises that already carries a message written for the
 * person who ran the command.
 *
 * Reported through `streams.err` rather than thrown at `bin.ts`, so an in-process test
 * can assert on the text, and so an expected refusal never reaches the user looking
 * like an unhandled exception. `bin.ts` stays the boundary for everything else.
 *
 * `MissingAuthoringAreaError` is not here: its own message names an internal path and
 * nothing to do about it, so the compile command replaces it rather than passing it
 * on.
 */
const REPORTED_FAILURES = [
  AuthoringProblemsError,
  InitRefusedError,
  ManifestError,
  ObstructedPathError,
  OutputConflictError,
  PackageProblemsError,
  RequiredLimitError,
  SettingsProblemError,
  SymlinkedDirectoryError,
] as const;

function isReportedFailure(error: unknown): error is Error {
  return REPORTED_FAILURES.some((type) => error instanceof type);
}

/**
 * The message for a filesystem error, or rethrows anything that is not one.
 *
 * Every stage of both commands wraps its call in the same two decisions: a defect in
 * this tool has to keep its stack trace and reach `src/bin.ts`, while a problem with
 * the user's target becomes one line naming the target and what was being done to it.
 * Only that last half differs per call site, so only that half is passed in.
 *
 * @throws the original error, unchanged, when it did not come from `node:fs`.
 */
function fsFailure(
  error: unknown,
  describe: (code: string, message: string) => string,
): string {
  const code = errnoOf(error);
  if (code === undefined) throw error;
  return describe(code, (error as Error).message);
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The command line that runs `command` against this target, for a message that tells
 * the user what to run next.
 *
 * Built rather than written out, because a machine-level run that is told to recover
 * with a bare `agent-instructions init <path>` would onboard the machine source as if it
 * were a repository, and migrate nothing from Claude Code's directory.
 */
function invocation(command: Command, target: Target): string {
  const machine = target.scope === "machine" ? "--machine " : "";
  return `agent-instructions ${command} ${machine}${target.root}`;
}

/**
 * Compiles the target, and either writes the result or, with `check`, reports what
 * writing it would change and leaves the target alone (ADR-004).
 *
 * Returns the process exit code. Every refusal this command reports happens before
 * anything is written, so it leaves the target exactly as it found it. A failure
 * during the write itself is the interruptible case `src/output-writer.ts` documents:
 * part of the output can be on disk with no manifest listing it, and the message says
 * so, because the next run refuses those paths by name until they are moved aside.
 *
 * Loading, rendering and planning are one path for both modes on purpose: a check that
 * reached its verdict any other way could disagree with the compile it is predicting.
 * The modes part only at the end, where one calls `applyPlan` and the other returns
 * without it, which is what makes "`--check` writes nothing" a property of the code
 * rather than something a test has to keep watch over.
 */
function compileCommand(
  target: Target,
  streams: CliStreams,
  { check }: { check: boolean },
): number {
  const targetRoot = target.root;
  let compiled: CompiledTarget;
  try {
    compiled = compileTarget(target);
  } catch (error) {
    if (error instanceof MissingAuthoringAreaError) {
      // A mistyped path is the commonest way to get here, and telling somebody to
      // create a directory inside a directory that is not there helps nobody.
      if (!isDirectory(targetRoot)) {
        streams.err(
          `${targetRoot} is not a directory, so there is nothing to compile.`,
        );
        return 1;
      }
      // Compile never onboards a target on its own (ADR-008), so the only useful
      // thing to say here is which command does.
      streams.err(
        `${error.expectedPath} does not exist, so ${targetRoot} has not been ` +
          "onboarded yet and there is nothing to compile.\n" +
          `Run: ${invocation("init", target)}\n` +
          "It migrates the existing instruction files into fragments and deletes " +
          "nothing; compiling them is this command's job afterwards.",
      );
      return 1;
    }
    // The loader turns only a missing area into an error of its own, so everything
    // else arrives as a bare fs error naming neither the target nor what to do about
    // it. `ENOTDIR` is the one that actually happens: a mistyped path that names a
    // file, or an `.agent-instructions` that is a file rather than a directory.
    streams.err(
      fsFailure(
        error,
        (code, message) =>
          `could not read the authoring area of ${targetRoot} (${code}): ${message}`,
      ),
    );
    return 1;
  }

  // Planning still only reads, so a failure here leaves the target as it was found.
  // Applying the plan is the one phase that can stop half way, which is why the two
  // are reported apart rather than as one write (`src/output-writer.ts`).
  let plan: WritePlan;
  try {
    plan = planOutput(target, compiled.files);
  } catch (error) {
    streams.err(
      fsFailure(
        error,
        (code, message) =>
          `could not inspect the output paths of ${targetRoot} (${code}): ` +
          `${message}\nNothing was written.`,
      ),
    );
    return 1;
  }

  if (check) {
    const code = reportDrift(target, plan, streams);
    reportSetAside(compiled, streams);
    reportNotesAndWarnings(compiled, streams);
    return code;
  }

  let result;
  try {
    result = applyPlan(target, plan);
  } catch (error) {
    streams.err(
      fsFailure(
        error,
        (code, message) =>
          `writing the output of ${targetRoot} failed (${code}): ${message}\n` +
          "Some output files may already be on disk without the manifest listing " +
          "them; the next run names each one, and moving it aside is the recovery.",
      ),
    );
    return 1;
  }

  // Named as a person finds them, which for the machine is where a variable may have
  // moved a directory rather than the form the manifest records (`displayPath`).
  const shown = (path: string) => displayPath(target, path);
  for (const path of result.written) streams.out(`  wrote   ${shown(path)}`);
  for (const path of result.deleted) streams.out(`  pruned  ${shown(path)}`);
  // Listed separately from the files, because it is the one thing a `--check` run
  // ahead of this one did not name (`src/output-writer.ts`, `removedDirectories`).
  for (const path of result.removedDirectories) {
    streams.out(`  removed ${shown(path)}/`);
  }
  if (result.manifestChanged) streams.out(`  wrote   ${plan.manifest.path}`);

  // The manifest counts as a written file here, so the summary adds up to the lines
  // above it rather than reporting one fewer than the reader just counted.
  const written = result.written.length + (result.manifestChanged ? 1 : 0);
  if (written === 0 && result.deleted.length === 0) {
    streams.out(`${targetRoot} is already up to date, nothing was written.`);
  } else {
    streams.out(
      `Compiled ${targetRoot}: ${written} written, ${result.deleted.length} ` +
        `pruned, ${result.unchanged.length} unchanged.`,
    );
  }

  reportSetAside(compiled, streams);
  reportNotesAndWarnings(compiled, streams);
  return 0;
}

/** `a`, `a and b`, `a, b and c`: a list a sentence can end on. */
function andList(items: readonly string[]): string {
  if (items.length < 2) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/**
 * Says which fragments were read and produced nothing, when any were.
 *
 * Otherwise a fragment that produced no output is indistinguishable from one the tool
 * never read. Both modes report it: a `--check` run listing no drift for such a fragment
 * has to be readable as "nothing to do yet" rather than as "up to date".
 *
 * **Nothing reaches this since AINST-13**, which compiled the last of the four kinds, so
 * it is silent until a fifth one is modelled and sequenced the way these were. Kept for
 * that rather than removed: the loader recognizes kinds that no compiler need handle
 * (`COMPILED_KINDS`), and the gap between those two lists is exactly what this reports.
 *
 * The second half of the message is read from `COMPILED_KINDS` rather than written out,
 * so it cannot say "only kind: rule is compiled so far" a ticket after that stopped
 * being true, which is what it did say until AINST-12.
 */

function reportSetAside(compiled: CompiledTarget, streams: CliStreams): void {
  if (compiled.setAside.length === 0) return;
  const kinds = [...new Set(compiled.setAside.map((f) => f.kind))].sort();
  streams.out(
    `${compiled.setAside.length} fragment(s) of kind ${kinds.join(", ")} were ` +
      `read and set aside; so far only ` +
      `${andList([...COMPILED_KINDS].sort())} fragments are compiled.`,
  );
}

/**
 * Reports what the reading machine has to be set to, then content that compiled and that
 * a provider still cannot reach.
 *
 * On stdout with the rest of a run's findings, not on stderr, and without touching the
 * exit code: every file was written, a note is about the machine that reads them, and a
 * warning is about content some provider does not reach rather than about something that
 * went wrong (`src/compile.ts`). Warnings come last on purpose, so the thing that wants a
 * decision is what a reader is left with.
 *
 * Both modes print it, for the same reason both print the set-aside line: a `--check`
 * run that reports no drift has said the committed output is current, which is true and
 * is not the same as saying every authored fragment is reachable.
 */
function reportNotesAndWarnings(compiled: CompiledTarget, streams: CliStreams): void {
  for (const note of compiled.notes) streams.out(`note: ${note}`);
  for (const warning of compiled.warnings) streams.out(`warning: ${warning}`);
}

/**
 * Reports what a compile would change, and returns the exit code saying whether it
 * would change anything (ADR-004, FR-5).
 *
 * Exit code 1 for drift rather than a code of its own. Every failure this CLI reports
 * is 1, and to whoever called `--check` drift and a refusal mean the same thing: the
 * committed output cannot be trusted, so do not commit on top of it.
 *
 * The report goes to stdout, like `compile`'s own. Drift is this command's finding
 * rather than something that went wrong, and the exit code is what carries the verdict.
 */
function reportDrift(
  target: Target,
  plan: WritePlan,
  streams: CliStreams,
): number {
  const drift = describeDrift(plan, (path) => displayPath(target, path));
  if (drift.length === 0) {
    streams.out(`${target.root} is up to date, a compile would change nothing.`);
    return 0;
  }

  for (const line of drift) streams.out(line);
  // Counted from the plan rather than from the report's lines, which a diff makes many
  // of. The manifest counts as a file, the same way `compile` counts it.
  const changed =
    plan.writes.length + plan.deletes.length + (plan.manifest.changed ? 1 : 0);
  streams.out("");
  streams.out(
    `${target.root} is out of date: ${changed} file(s) would change.\n` +
      nextStep(target),
  );
  return 1;
}

/**
 * What to do about drift a check found.
 *
 * Compiling is the answer everywhere but where the compile would be refused: a machine
 * source that is not this machine's main checkout, a worktree above all, checked against
 * the live directories (FR-27). What the check showed there is what its merge would change
 * here once the main checkout is compiled.
 */
function nextStep(target: Target): string {
  // A run whose every directory is away from the live ones may compile from any root,
  // which is the scratch home a worktree's change is tried out in.
  if (
    target.scope === "machine" &&
    liveWriteProblem(target.root, target.locations) !== undefined
  ) {
    const configured = target.locations.configuredRoot;
    return (
      "That is what this source would change on this machine. Only the main " +
      "checkout writes here, so it takes effect once the change is merged and " +
      "compiled there: " +
      `agent-instructions compile --machine ${configured ?? "<main checkout>"}`
    );
  }
  return `Run: ${invocation("compile", target)}`;
}

/**
 * Migrates the target into an authoring area.
 *
 * The report ends with the compile that has to follow, because `init`'s own output is
 * fragments rather than anything a provider reads: until that compile runs, the
 * target's instruction files are still the untouched originals (ADR-008).
 */
function initCommand(target: Target, streams: CliStreams): number {
  const targetRoot = target.root;
  let result;
  try {
    result = initTarget(target);
  } catch (error) {
    // A path that is not a directory reaches `initTarget` as an ordinary fs error
    // naming neither the target nor the command, the same way it does for compile.
    streams.err(
      fsFailure(
        error,
        (code, message) => `could not onboard ${targetRoot} (${code}): ${message}`,
      ),
    );
    return 1;
  }

  const shown = (path: string) => displayPath(target, path);
  const entryFile = onboardingShape(target).entryFile;
  for (const path of result.fragments) streams.out(`  wrote   ${path}`);
  streams.out(`  wrote   ${result.manifestPath}`);
  streams.out(
    `Onboarded ${targetRoot}: ${result.fragments.length - result.defaults.length} ` +
      `fragment(s) from ${result.migrated.length} existing file(s), none of which ` +
      "were changed.",
  );
  // The one fragment nothing was migrated into, so the count above leaves it out and
  // this line says what it is. It heads both entry files after the first compile, which
  // would otherwise be the first anybody heard of it (ADR-012).
  for (const path of result.defaults) {
    streams.out(
      `Added ${path}, the default rule telling every agent that these files are ` +
        "compiled and where to change them (ADR-012).",
    );
  }
  // The repository's own rule of that name was migrated as written, so whoever reads
  // this knows which text won and where the other one is to compare.
  if (result.defaultKeptOutBy !== undefined) {
    streams.out(
      `${result.defaultKeptOutBy} takes the default rule's name, ${DEFAULT_RULE_NAME}, ` +
        "so it was migrated as written and the default was not added. The default's " +
        "text is in agent-instructions' own docs/GUIDE.md, under \"Onboard an existing " +
        'repository" (ADR-012).',
    );
  }
  // An empty source became no fragment, and the manifest claims it all the same. Said
  // here because what the next command then does to it is otherwise only visible in
  // that command's diff (`src/rule-migration.ts`). The entry file is the exception and
  // needs its own sentence: compile produces it on every run, so an empty one is
  // rewritten rather than removed, holding the default rule where there is one, since
  // that rule is core.
  const emptyRules = result.empty.filter((path) => path !== entryFile);
  if (emptyRules.length > 0) {
    streams.out(
      `${emptyRules.length} migrated file(s) held nothing, so they became no ` +
        `fragment and the first compile removes them: ${emptyRules.map(shown).join(", ")}`,
    );
  }
  if (result.empty.length > emptyRules.length) {
    streams.out(
      `${shown(entryFile)} held nothing, so it became no fragment and the first ` +
        "compile regenerates it rather than removing it, " +
        (result.defaults.length > 0 ? "holding the default rule alone." : "empty."),
    );
  }
  // Claimed without being read from, which only a machine target has
  // (`src/onboarding-shape.ts`). Worth a line of its own: the manifest now lists another
  // provider's file, and seeing that for the first time in a compile's output would be a
  // surprise.
  if (result.claimed.length > 0) {
    streams.out(
      `${result.claimed.length} other provider file(s) already existed holding ` +
        "nothing, so the manifest claims them and the first compile fills them: " +
        result.claimed.map(shown).join(", "),
    );
  }

  // A description taken from the text rather than the frontmatter is the one guess a
  // migration makes, and it reaches every provider on the next compile, so each is named
  // for a person to read first. It is close to Claude Code's own fallback and differs
  // from it on purpose (`src/capability-migration.ts`, ADR-008).
  if (result.derived.length > 0) {
    streams.out(
      `${result.derived.length} migrated file(s) declared no description, so one was ` +
        "taken from the first paragraph of the text that is not a heading (ADR-008). " +
        "Check each before compiling:\n" +
        result.derived
          .map(({ fragmentPath, description }) => `  ${fragmentPath}: ${description}`)
          .join("\n"),
    );
  }

  // Installed from another repository and maintained there, so neither migrated nor
  // claimed (ADR-008, as amended in AINST-26). Named so their absence from the fragments
  // reads as the decision it is.
  if (result.external.length > 0) {
    streams.out(
      `${result.external.length} skill(s), command(s) or subagent(s) are symlinks ` +
        "into another repository and stay with it, neither migrated nor claimed:\n" +
        result.external.map((path) => `  ${shown(path)}`).join("\n"),
    );
  }

  // Another provider's directory with hand-placed files: the compile writes those
  // directories from the fragments, so a colliding name is refused rather than
  // overwritten (`src/init.ts`, FR-6).
  if (result.unmigrated.length > 0) {
    streams.out(
      `${result.unmigrated.length} ` +
        `${result.unmigrated.length === 1 ? "directory" : "directories"} of another ` +
        "provider already " +
        `${result.unmigrated.length === 1 ? "holds" : "hold"} files placed by hand, ` +
        "which init leaves untouched:\n" +
        result.unmigrated
          .map(
            ({ path, files }) =>
              `  ${shown(path)}/ (${files} file(s))`,
          )
          .join("\n") +
        "\nA fragment named after one of them will be refused by the first compile " +
        "rather than overwrite it. Move that file aside, or give the fragment another " +
        "name.",
    );
  }

  for (const found of result.imports) {
    // Migrated as written, since Claude Code goes on expanding them. Said here because
    // in AGENTS.md they are literal text pointing nowhere, and the file behind each one
    // reaches the other three providers not at all (`docs/PROVIDERS.md`, "Claude Code:
    // entry file"; ADR-008).
    streams.out(
      `${shown(found.sourcePath)} carries @path imports, which only Claude Code expands; ` +
        `in ${AGENTS_FILE} they stay literal text:\n` +
        found.lines.map((line) => `  ${line}`).join("\n"),
    );
  }
  streams.out(
    `Review the fragments, then run: ${invocation("compile", target)}`,
  );
  return 0;
}

/**
 * The target a path names, or why this run may not work on it.
 *
 * A machine target needs its directories resolved from the environment, and is refused
 * when they are where its source is, or when a run that writes would reach the live ones
 * from a root other than the configured main checkout (FR-27); `--check` writes nothing
 * and runs from any root. A repository is refused when it is one of those directories or
 * the configured machine source, which is the flag forgotten. An environment the
 * directories cannot be resolved from refuses a machine target and leaves a repository
 * alone, which needs none of it.
 */
function locateTarget(
  path: string,
  machine: boolean,
  env: Environment,
  { writes, command }: { writes: boolean; command: Command },
): { target: Target } | { problem: string } {
  const locations = resolveMachineLocations(env);
  if (!machine) {
    const problem =
      "problem" in locations ? undefined : repositoryRootProblem(path, locations);
    return problem === undefined ? { target: repositoryTarget(path) } : { problem };
  }
  if ("problem" in locations) return locations;
  const problem =
    machineRootProblem(path, locations) ??
    (writes ? liveWriteProblem(path, locations, command) : undefined);
  return problem === undefined ? { target: machineTarget(path, locations) } : { problem };
}

/**
 * Runs the CLI and returns the process exit code.
 *
 * Synchronous on purpose, and meant to stay that way: this is a one-shot local tool
 * that reads and writes a handful of files with nothing to overlap, so the
 * synchronous `node:fs` API keeps stack traces and error handling straightforward.
 * Making the pipeline asynchronous later means changing this signature and `bin.ts`
 * with it, which should be a decision rather than a drift.
 *
 * `env` is where a machine-level run finds its directories, `HOME` among them. It is a
 * parameter so that a test states the whole environment it runs in rather than
 * inheriting the shell's, where a `CLAUDE_CONFIG_DIR` or a `CODEX_HOME` would reach the
 * live directories.
 */
export function run(
  argv: readonly string[],
  streams: CliStreams,
  env: Environment = process.env,
): number {
  let values: {
    version?: boolean;
    help?: boolean;
    check?: boolean;
    machine?: boolean;
  };
  let positionals: string[];

  try {
    ({ values, positionals } = parseArgs({
      args: [...argv],
      options: {
        version: { type: "boolean", short: "v" },
        help: { type: "boolean", short: "h" },
        // No short form. `-c` is the obvious one and reads as "compile", which is the
        // command this modifies rather than anything it does.
        check: { type: "boolean" },
        // A flag rather than a command of its own, and it still takes the path: the
        // pipeline is the same one (ADR-003), and naming the path keeps the guard
        // against an unnamed target intact and lets a test drive the whole mode
        // against a temporary directory instead of the machine's real files.
        machine: { type: "boolean" },
      },
      allowPositionals: true,
      strict: true,
    }));
  } catch (error) {
    streams.err(error instanceof Error ? error.message : String(error));
    streams.err(USAGE);
    return 1;
  }

  if (values.version === true) {
    streams.out(readPackageVersion());
    return 0;
  }

  if (values.help === true) {
    streams.out(USAGE);
    return 0;
  }

  const [command, ...rest] = positionals;

  if (command === undefined) {
    streams.err(USAGE);
    return 1;
  }

  if (!isCommand(command)) {
    streams.err(`Unknown command: ${command}`);
    streams.err(USAGE);
    return 1;
  }

  // Deliberately no default of the current directory. Both commands write files, and a
  // run from the wrong shell directory would work on a repository nobody named. An
  // empty string passes a length check and then resolves against the process's own
  // directory, which is exactly the run this guard exists to prevent. An unset shell
  // variable is the way it happens.
  if (rest.length !== 1 || rest[0] === undefined || rest[0] === "") {
    streams.err(
      rest.length > 1
        ? `${command} takes one path, but got ${rest.length}: ${rest.join(", ")}`
        : `${command} needs the path of the ` +
            (values.machine === true
              ? "machine-level source to work on."
              : "repository to work on."),
    );
    streams.err(USAGE);
    return 1;
  }

  // Rejected rather than ignored. `init` writes fragments from files it did not
  // generate, so there is no compiled output for a check to compare against, and a
  // flag silently doing nothing would read as a dry run that had passed.
  if (command === "init" && values.check === true) {
    streams.err("init takes no --check; only compile can report drift.");
    streams.err(USAGE);
    return 1;
  }

  // Before either command, because both would otherwise write somewhere nobody meant,
  // and neither would have anything to undo it with (`src/machine-locations.ts`).
  const located = locateTarget(rest[0], values.machine === true, env, {
    writes: command === "init" || values.check !== true,
    command,
  });
  if ("problem" in located) {
    streams.err(located.problem);
    return 1;
  }
  const { target } = located;

  try {
    return command === "init"
      ? initCommand(target, streams)
      : compileCommand(target, streams, { check: values.check === true });
  } catch (error) {
    if (isReportedFailure(error)) {
      streams.err(error.message);
      return 1;
    }
    throw error;
  }
}
