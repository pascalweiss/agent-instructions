import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { after, beforeEach, test } from "node:test";

import { compileTarget } from "./compile.ts";
import { AUTHORING_AREA } from "./fragments.ts";
import {
  hasChanges,
  ManifestError,
  manifestOf,
  ObstructedPathError,
  MANIFEST_PATH,
  MANIFEST_VERSION,
  OutputConflictError,
  planOutput,
  SymlinkedDirectoryError,
  writeOutput,
  writeSeedManifest,
} from "./output-writer.ts";
import { machineTarget, repositoryTarget, type MachineTarget, type Target } from "./target.ts";
import { makeScratchDir } from "./test-support/paths.ts";
import {
  filesIn,
  copyFixtureTarget,
  copyMachineTarget,
  isExecutableAt,
  locationsFor,
  snapshot,
  type MachineFixture,
} from "./test-support/targets.ts";

const scratch = makeScratchDir("output-writer");

after(() => {
  rmSync(scratch, { recursive: true, force: true });
});

let root: string;
let target: Target;
let nextTarget = 0;

beforeEach(() => {
  root = copyFixtureTarget(scratch, "sample-repo", `target-${(nextTarget += 1)}`);
  target = repositoryTarget(root);
});

/** The whole pipeline ahead of the write, the way the CLI runs it (`src/compile.ts`). */
function compile() {
  return compileTarget(target).files;
}

function read(relativePath: string): string {
  return readFileSync(join(root, ...relativePath.split("/")), "utf8");
}

function manifest(): { version: number; generated: string[] } {
  return JSON.parse(read(MANIFEST_PATH));
}

/**
 * Every file in the target with the exact time it was last written.
 *
 * Nanosecond resolution, because two writes inside one test can land in the same
 * millisecond and a coarser clock would report an overwritten file as untouched,
 * which is the very thing this is here to catch.
 */
function mtimes(): Map<string, bigint> {
  const found = new Map<string, bigint>();
  for (const entry of readdirSync(root, {
    withFileTypes: true,
    recursive: true,
  })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    found.set(path, statSync(path, { bigint: true }).mtimeNs);
  }
  return found;
}

function writeFileAt(relativePath: string, content: string): void {
  const path = join(root, ...relativePath.split("/"));
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, content, "utf8");
}

/**
 * Every path a compile of `sample-repo` produces, rules and capabilities together.
 *
 * One list rather than two, because nothing in this component distinguishes them: it is
 * handed rendered files and owns the write, whichever compiler produced them
 * (`src/output-writer.ts`). Keeping the skill and subagent paths here is what proves
 * AINST-12's third criterion, that idempotency and pruning hold for those files too,
 * without a parallel set of tests asserting it again.
 */
const OUTPUT_PATHS = [
  "AGENTS.md",
  "CLAUDE.md",
  ".claude/rules/block-tags.md",
  ".claude/rules/defaults.md",
  ".claude/rules/git.md",
  ".agents/rules/example.md",
  ".agents/rules/block-tags.md",
  ".agents/rules/defaults.md",
  ".agents/rules/git.md",
  ".agents/skills/deploy/SKILL.md",
  ".claude/skills/deploy/SKILL.md",
  ".claude/commands/deploy.md",
  ".opencode/commands/deploy.md",
  ".claude/agents/critic.md",
  ".agents/agents/critic/agent.md",
  ".opencode/agents/critic.md",
];

test("a first compile writes every output file and records it in the manifest", () => {
  const result = writeOutput(target, compile());

  assert.deepEqual([...result.written].sort(), [...OUTPUT_PATHS].sort());
  assert.deepEqual(result.deleted, []);
  assert.deepEqual(result.unchanged, []);
  assert.equal(result.manifestChanged, true);

  for (const path of OUTPUT_PATHS) {
    assert.ok(existsSync(join(root, ...path.split("/"))), `${path} is missing`);
  }
  assert.equal(manifest().version, MANIFEST_VERSION);
});

// AC 1: a second run against an unchanged area changes nothing at all (FR-5).
test("compiling twice touches no file the second time, the manifest included", () => {
  writeOutput(target, compile());
  const before = mtimes();

  const result = writeOutput(target, compile());

  assert.deepEqual(result.written, []);
  assert.deepEqual(result.deleted, []);
  assert.equal(result.manifestChanged, false);
  assert.deepEqual([...result.unchanged].sort(), [...OUTPUT_PATHS].sort());
  assert.deepEqual(mtimes(), before, "a file was rewritten with identical content");
});

test("a plan for an unchanged target reports that there is nothing to do", () => {
  writeOutput(target, compile());

  assert.equal(hasChanges(planOutput(target, compile())), false);
});

/*
 * The three tests below cover what a plan says each write would replace. The Check
 * Engine renders that (`src/check.ts`), and nothing else in the tool reads it, so
 * without these the distinction between a created file, a changed one and a replaced
 * symlink would only be checked through the CLI's printed output.
 */

function planned(path: string) {
  return planOutput(target, compile()).writes.find(
    (write) => write.file.path === path,
  );
}

test("a plan says a path holds nothing when the target has never been compiled", () => {
  assert.deepEqual(planned("AGENTS.md")?.existing, { kind: "absent" });
});

test("a plan carries the current content of a generated file it would rewrite", () => {
  writeOutput(target, compile());
  const before = read("AGENTS.md");
  writeFileAt("AGENTS.md", "hand-edited\n");

  assert.deepEqual(planned("AGENTS.md")?.existing, {
    kind: "file",
    content: "hand-edited\n",
    bytes: Buffer.from("hand-edited\n"),
    executable: false,
  });
  assert.notEqual(before, "hand-edited\n");
});

// A `CLAUDE.md` symlinked onto `AGENTS.md` is the shape ADR-001 retired, and the plan
// has to report it as a symlink rather than as its target's content: reading through
// the link would compare the compiled output against the wrong file entirely.
test("a plan reports a symlinked output path as a symlink, not as its target", () => {
  writeOutput(target, compile());
  rmSync(join(root, "CLAUDE.md"));
  symlinkSync("AGENTS.md", join(root, "CLAUDE.md"));

  assert.deepEqual(planned("CLAUDE.md")?.existing, { kind: "symlink" });
});

/*
 * AINST-58: the executable bit is output like the bytes are (ADR-010). A script resource
 * is written executable, and a file whose bytes are right and whose bit is not is a write
 * the run corrects, not a file it leaves alone.
 */

const SCRIPT = ".claude/skills/deploy/scripts/release.sh";
const NOTES = ".claude/skills/deploy/notes.txt";

function withModes() {
  return [
    ...compile(),
    { path: SCRIPT, content: "#!/bin/sh\n", executable: true },
    { path: NOTES, content: "notes\n" },
  ];
}

test("an executable output is written with the owner's execute bit, a plain one without", () => {
  writeOutput(target, withModes());

  assert.equal(isExecutableAt(root, SCRIPT), true);
  assert.equal(isExecutableAt(root, NOTES), false);
  const again = writeOutput(target, withModes());
  assert.deepEqual(again.written, []);
  assert.ok(again.unchanged.includes(SCRIPT));
});

test("a file whose bit alone differs is a write, and the run corrects it", () => {
  writeOutput(target, withModes());
  chmodSync(join(root, ...SCRIPT.split("/")), 0o644);
  // A hand chmod on something this tool renders is drift as well.
  chmodSync(join(root, ...NOTES.split("/")), 0o755);

  const plan = planOutput(target, withModes());
  assert.deepEqual(
    plan.writes.map(({ file, existing }) => ({
      path: file.path,
      executable: existing.kind === "file" ? existing.executable : undefined,
    })),
    [
      { path: SCRIPT, executable: false },
      { path: NOTES, executable: true },
    ],
  );

  const result = writeOutput(target, withModes());
  assert.deepEqual(result.written, [SCRIPT, NOTES]);
  assert.equal(read(SCRIPT), "#!/bin/sh\n");
  assert.equal(isExecutableAt(root, SCRIPT), true);
  assert.equal(isExecutableAt(root, NOTES), false);
  assert.equal(hasChanges(planOutput(target, withModes())), false);
});

// AC 2: removing a fragment removes its file, its body, and its manifest entry.
test("deleting a fragment prunes its rules file, its AGENTS.md body and its entry", () => {
  writeOutput(target, compile());
  assert.match(read("AGENTS.md"), /# Git conventions/);

  rmSync(join(root, ".agent-instructions", "rules", "git.md"));
  const result = writeOutput(target, compile());

  assert.deepEqual(result.deleted, [".agents/rules/git.md", ".claude/rules/git.md"]);
  assert.equal(existsSync(join(root, ".claude", "rules", "git.md")), false);
  assert.equal(existsSync(join(root, ".agents", "rules", "git.md")), false);
  assert.doesNotMatch(read("AGENTS.md"), /# Git conventions/);
  assert.ok(!manifest().generated.includes(".claude/rules/git.md"));
  // The fragments that stayed are untouched, so pruning one does not rewrite the rest.
  assert.deepEqual(result.written, ["AGENTS.md"]);
});

test("a stale path somebody already removed by hand is not an error", () => {
  writeOutput(target, compile());

  rmSync(join(root, ".agent-instructions", "rules", "git.md"));
  rmSync(join(root, ".claude", "rules", "git.md"));

  assert.deepEqual(writeOutput(target, compile()).deleted, [
    ".agents/rules/git.md",
    ".claude/rules/git.md",
  ]);
});

// AC 3: a file no manifest ever listed is never touched, neither written nor pruned.
test("a hand-authored file under .claude/rules/ is left exactly as it was", () => {
  writeOutput(target, compile());
  writeFileAt(".claude/rules/handwritten.md", "# By hand\n\nNot from a fragment.\n");
  const before = mtimes();

  const result = writeOutput(target, compile());

  assert.deepEqual(result.deleted, []);
  assert.ok(!manifest().generated.includes(".claude/rules/handwritten.md"));
  assert.equal(read(".claude/rules/handwritten.md"), "# By hand\n\nNot from a fragment.\n");
  assert.deepEqual(mtimes(), before);
});

// AC 4: an existing, unlisted file at an output path stops the run instead of dying.
test("an unlisted file at an output path refuses the run and names it", () => {
  writeFileAt(".claude/rules/git.md", "# Mine\n\nWritten by a person.\n");

  assert.throws(
    () => writeOutput(target, compile()),
    (error: unknown) => {
      assert.ok(error instanceof OutputConflictError);
      assert.deepEqual(error.conflicts, [
        { path: ".claude/rules/git.md", sourcePath: "rules/git.md" },
      ]);
      assert.match(error.message, /\.claude\/rules\/git\.md \(rules\/git\.md/);
      return true;
    },
  );

  assert.equal(read(".claude/rules/git.md"), "# Mine\n\nWritten by a person.\n");
  assert.equal(existsSync(join(root, "AGENTS.md")), false, "nothing may be written");
  assert.equal(existsSync(join(root, ...MANIFEST_PATH.split("/"))), false);
});

test("every conflicting path is named at once, not one run at a time", () => {
  writeFileAt("CLAUDE.md", "# Mine\n");
  writeFileAt(".claude/rules/defaults.md", "# Also mine\n");

  assert.throws(
    () => writeOutput(target, compile()),
    (error: unknown) => {
      assert.ok(error instanceof OutputConflictError);
      assert.deepEqual(
        error.conflicts.map((conflict) => conflict.path).sort(),
        [".claude/rules/defaults.md", "CLAUDE.md"],
      );
      return true;
    },
  );
});

/**
 * ADR-007 as amended, and ADR-008: `init` leaves the files it migrated from in place
 * and seeds the manifest with them, so the first compile writes over its own output
 * instead of refusing every path. The guard is narrowed by that seeding, not removed,
 * which the previous test is the other half of.
 */
test("a manifest seeded by init lets the first compile write the files it migrated from", () => {
  writeFileAt("CLAUDE.md", "# Migrated by hand\n");
  writeFileAt(".claude/rules/git.md", "# Migrated by hand\n");
  writeFileAt(
    MANIFEST_PATH,
    `${JSON.stringify({
      version: MANIFEST_VERSION,
      generated: ["CLAUDE.md", ".claude/rules/git.md"],
    })}\n`,
  );

  const result = writeOutput(target, compile());

  assert.deepEqual([...result.written].sort(), [...OUTPUT_PATHS].sort());
  assert.match(read("CLAUDE.md"), /# Example fragment/);
});

// AC 5: the manifest is exactly the run's output set, every time.
test("the manifest lists exactly what the run produced, sorted and without itself", () => {
  writeOutput(target, compile());

  assert.deepEqual(manifest().generated, [...OUTPUT_PATHS].sort());
  assert.ok(!manifest().generated.includes(MANIFEST_PATH));

  rmSync(join(root, ".agent-instructions", "rules", "defaults.md"));
  writeOutput(target, compile());

  assert.deepEqual(
    manifest().generated,
    OUTPUT_PATHS.filter((path) => !path.endsWith("/defaults.md")).sort(),
  );
});

/**
 * A `CLAUDE.md` symlinked onto `AGENTS.md` is the shape ADR-001 retired, and it is
 * still on disk in repositories this tool will be pointed at. Writing through it
 * would put Claude's entry file into `AGENTS.md`, silently, under the name of the
 * file that was asked for.
 */
test("a listed symlink at an output path is replaced, not written through", () => {
  writeFileAt("AGENTS.md", "# Untouched\n");
  symlinkSync("AGENTS.md", join(root, "CLAUDE.md"));
  writeFileAt(
    MANIFEST_PATH,
    `${JSON.stringify({ version: MANIFEST_VERSION, generated: ["AGENTS.md", "CLAUDE.md"] })}\n`,
  );

  writeOutput(target, compile());

  assert.equal(lstatSync(join(root, "CLAUDE.md")).isSymbolicLink(), false);
  assert.match(read("CLAUDE.md"), /# Example fragment/);
  assert.match(read("AGENTS.md"), /# Git conventions/);
});

test("an unlisted symlink at an output path is refused like any other file", () => {
  writeFileAt("elsewhere.md", "# Elsewhere\n");
  symlinkSync("elsewhere.md", join(root, "CLAUDE.md"));

  assert.throws(() => writeOutput(target, compile()), OutputConflictError);
  assert.equal(read("elsewhere.md"), "# Elsewhere\n");
});

test("a manifest that is not valid JSON is refused, naming the file", () => {
  writeFileAt(MANIFEST_PATH, "{ not json\n");

  assert.throws(() => writeOutput(target, compile()), (error: unknown) => {
    assert.ok(error instanceof ManifestError);
    assert.equal(error.manifestPath, MANIFEST_PATH);
    assert.match(error.message, /is not valid JSON/);
    return true;
  });
});

test("a manifest from a schema version this build does not know is refused", () => {
  writeFileAt(MANIFEST_PATH, `${JSON.stringify({ version: 99, generated: [] })}\n`);

  assert.throws(
    () => writeOutput(target, compile()),
    (error: unknown) => {
      assert.ok(error instanceof ManifestError);
      assert.match(error.message, /declares version 99/);
      return true;
    },
  );
});

test("a manifest entry that escapes the target is refused rather than deleted", () => {
  writeFileAt(
    MANIFEST_PATH,
    `${JSON.stringify({ version: MANIFEST_VERSION, generated: ["../outside.md"] })}\n`,
  );

  assert.throws(
    () => writeOutput(target, compile()),
    (error: unknown) => {
      assert.ok(error instanceof ManifestError);
      assert.match(error.message, /is not a path this target writes/);
      return true;
    },
  );
});

test("a manifest with no generated array is refused", () => {
  writeFileAt(MANIFEST_PATH, `${JSON.stringify({ version: MANIFEST_VERSION })}\n`);

  assert.throws(() => writeOutput(target, compile()), ManifestError);
});

test("a manifest whose top level is not an object is refused", () => {
  writeFileAt(MANIFEST_PATH, `${JSON.stringify(["CLAUDE.md"])}\n`);

  assert.throws(
    () => writeOutput(target, compile()),
    (error: unknown) => {
      assert.ok(error instanceof ManifestError);
      assert.match(error.message, /is not a JSON object/);
      return true;
    },
  );
});

test("a generated entry that is not a string is refused", () => {
  writeFileAt(
    MANIFEST_PATH,
    `${JSON.stringify({ version: MANIFEST_VERSION, generated: [42] })}\n`,
  );

  assert.throws(() => writeOutput(target, compile()), ManifestError);
});

test("a manifest that cannot be read at all is refused as a manifest problem", () => {
  rmSync(join(root, ...MANIFEST_PATH.split("/")), { force: true });
  mkdirSync(join(root, ...MANIFEST_PATH.split("/")));

  assert.throws(
    () => writeOutput(target, compile()),
    (error: unknown) => {
      assert.ok(error instanceof ManifestError);
      assert.match(error.message, /could not be read \(EISDIR\)/);
      return true;
    },
  );
});

/**
 * A directory where a generated file belongs can be neither compared nor removed. The
 * run says so before writing anything, rather than updating the files it can and then
 * dying on `rmSync` with a bare EISDIR naming no cause.
 */
test("a directory at a path the manifest lists stops the run before it writes", () => {
  writeOutput(target, compile());
  rmSync(join(root, "CLAUDE.md"));
  mkdirSync(join(root, "CLAUDE.md"));

  assert.throws(() => writeOutput(target, compile()), /CLAUDE\.md/);
  assert.equal(lstatSync(join(root, "CLAUDE.md")).isDirectory(), true);
});

test("a directory at a path being pruned stops the run before it writes", () => {
  writeOutput(target, compile());
  const agentsBefore = read("AGENTS.md");

  rmSync(join(root, ".agent-instructions", "rules", "git.md"));
  rmSync(join(root, ".claude", "rules", "git.md"));
  mkdirSync(join(root, ".claude", "rules", "git.md"));

  assert.throws(
    () => writeOutput(target, compile()),
    /are not files, so this run can neither replace nor remove them/,
  );
  // The write loop would otherwise already have rewritten this before the prune failed.
  assert.equal(read("AGENTS.md"), agentsBefore);
});

test("an output path outside the target is a wiring error, not a write", () => {
  assert.throws(
    () => writeOutput(target, [{ path: "../escape.md", content: "no\n" }]),
    /not a path this target writes/,
  );
  assert.throws(
    () => writeOutput(target, [{ path: MANIFEST_PATH, content: "no\n" }]),
    /this tool's own tracking state/,
  );
});

test("an empty authoring area writes two empty entry files and nothing else", () => {
  const emptyRoot = copyFixtureTarget(scratch, "empty-area", "empty-target");
  const empty = repositoryTarget(emptyRoot);

  const result = writeOutput(empty, compileTarget(empty).files);

  assert.deepEqual([...result.written].sort(), ["AGENTS.md", "CLAUDE.md"]);
  assert.equal(readFileSync(join(emptyRoot, "AGENTS.md"), "utf8"), "");
  assert.equal(existsSync(join(emptyRoot, ".claude")), false);
});

/*
 * `writeSeedManifest` is the one entry point `init` uses (ADR-007 as amended). It is
 * exercised through that command end to end; these two cover the shape it writes and
 * the guard it documents, so neither depends on init's own behaviour.
 */

test("a seeded manifest carries the version and the claimed paths, sorted", () => {
  writeSeedManifest(target, ["CLAUDE.md", ".claude/rules/git.md"]);

  assert.deepEqual(manifest(), {
    version: MANIFEST_VERSION,
    generated: [".claude/rules/git.md", "CLAUDE.md"],
  });
});

test("seeding a path outside the target is a wiring error, not a write", () => {
  assert.throws(
    () => writeSeedManifest(target, ["CLAUDE.md", "../escaped.md"]),
    /not a path this target writes/,
  );
  // Every path is checked before the file is written, so the valid one did not land
  // either: a half-seeded manifest would claim files nothing migrated from.
  assert.equal(existsSync(join(root, ...MANIFEST_PATH.split("/"))), false);
});

/*
 * The machine-level target (ADR-003). Every one of its destinations lies in a provider
 * directory outside its root, which holds the machine source and nothing else, so these
 * cover both sides: that such a path is written and tracked like any other, and that
 * nothing it does not declare is reachable.
 *
 * Every one of them runs inside a home directory of its own under `.tmp/`
 * (`copyMachineTarget`), never against the machine's real `~/.claude`,
 * `~/.config/opencode` or `~/.gemini`.
 */

let machineHome: string;
let machine: MachineTarget;
let built: MachineFixture;
let nextMachine = 0;

/**
 * A fresh machine target, built per test rather than in a `beforeEach`.
 *
 * The hook would run for every test in this file, repository ones included, and copy a
 * fixture each of them never looks at.
 */
function buildMachine(): void {
  built = copyMachineTarget(scratch, "sample-repo", `machine-${(nextMachine += 1)}`);
  machineHome = built.home;
  machine = built.target;
}

/** The whole pipeline ahead of the write, for the machine target. */
function compileMachine() {
  return compileTarget(machine).files;
}

function readFromHome(relativePath: string): string {
  return readFileSync(join(machineHome, ...relativePath.split("/")), "utf8");
}

function machineManifest(): {
  version: number;
  directories: Record<string, string>;
  generated: string[];
} {
  return JSON.parse(readFileSync(manifestOf(machine).file, "utf8"));
}

/** A machine manifest listing `generated`, recorded for this run's own directories. */
function writeMachineManifest(generated: readonly string[]): void {
  const file = manifestOf(machine).file;
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(
    file,
    `${JSON.stringify({
      version: MANIFEST_VERSION,
      scope: "machine",
      directories: Object.fromEntries(
        machine.locations.providers.map((provider) => [
          provider.spec.defaultPath,
          provider.path,
        ]),
      ),
      generated,
    })}\n`,
    "utf8",
  );
}

test("a machine run writes each provider's own global file, none inside the root", () => {
  buildMachine();
  const source = snapshot(machine.root);

  const result = writeOutput(machine, compileMachine());

  assert.deepEqual([...result.written].sort(), [
    ".agents/skills/deploy/SKILL.md",
    ".claude/CLAUDE.md",
    ".claude/agents/critic.md",
    ".claude/commands/deploy.md",
    ".claude/rules/block-tags.md",
    ".claude/rules/defaults.md",
    ".claude/rules/git.md",
    ".claude/skills/deploy/SKILL.md",
    ".codex/AGENTS.md",
    ".codex/agents/critic.toml",
    ".config/opencode/AGENTS.md",
    ".config/opencode/agents/critic.md",
    ".config/opencode/commands/deploy.md",
    ".gemini/GEMINI.md",
    ".gemini/config/agents/critic/agent.md",
    ".gemini/config/rules/block-tags.md",
    ".gemini/config/rules/defaults.md",
    ".gemini/config/rules/example.md",
    ".gemini/config/rules/git.md",
    ".gemini/config/skills/deploy/SKILL.md",
  ]);
  // Nothing is generated inside the machine source, its manifest included (ADR-003).
  assert.deepEqual(snapshot(machine.root), source);
  assert.ok(readFromHome(".claude/CLAUDE.md").length > 0);
  // Populated independently from the same rendering rather than one pointing at the
  // other, and identical because every rule reaches every provider (ADR-001, FR-4).
  assert.equal(
    readFromHome(".config/opencode/AGENTS.md"),
    readFromHome(".gemini/GEMINI.md"),
  );
  assert.ok(readFromHome(".gemini/GEMINI.md").length > 0);
  // Codex's global file carries the same body as the other two (ADR-003, as amended in
  // AINST-25), and there is no `AGENTS.md` beside Claude Code's entry file: nothing reads
  // one there (`docs/PROVIDERS.md`, "Machine-level paths").
  assert.equal(readFromHome(".codex/AGENTS.md"), readFromHome(".gemini/GEMINI.md"));
  assert.equal(existsSync(join(machineHome, ".claude", "AGENTS.md")), false);
});

test("a machine run records every destination in its manifest, outside the source", () => {
  buildMachine();
  writeOutput(machine, compileMachine());

  const { generated, directories } = machineManifest();

  // In the state directory under the home, per machine (ADR-007, as amended in AINST-57).
  assert.equal(
    manifestOf(machine).file,
    join(machineHome, ".local", "state", "agent-instructions", "machine-manifest.json"),
  );
  assert.equal(existsSync(join(machine.root, ...MANIFEST_PATH.split("/"))), false);
  assert.ok(generated.includes(".claude/CLAUDE.md"));
  assert.ok(generated.includes(".config/opencode/AGENTS.md"));
  assert.ok(generated.includes(".gemini/GEMINI.md"));
  // Each entry names its provider directory rather than where it is, and the manifest
  // records where each directory was, so a later run can tell when a variable moved one.
  assert.equal(generated.some((path) => path.startsWith("/")), false);
  assert.deepEqual(directories, {
    ".claude": join(machineHome, ".claude"),
    ".codex": join(machineHome, ".codex"),
    ".gemini": join(machineHome, ".gemini"),
    ".config/opencode": join(machineHome, ".config", "opencode"),
    ".agents": join(machineHome, ".agents"),
  });
});

test("a second machine run against an unchanged area changes nothing", () => {
  buildMachine();
  writeOutput(machine, compileMachine());
  const before = snapshot(machineHome);

  const result = writeOutput(machine, compileMachine());

  assert.deepEqual(result.written, []);
  assert.equal(result.manifestChanged, false);
  assert.deepEqual(snapshot(machineHome), before);
});

test("a machine run prunes a rules file whose fragment is gone", () => {
  buildMachine();
  writeOutput(machine, compileMachine());
  rmSync(join(machine.root, AUTHORING_AREA, "rules", "git.md"));

  assert.deepEqual(writeOutput(machine, compileMachine()).deleted, [
    ".claude/rules/git.md",
    ".gemini/config/rules/git.md",
  ]);
  assert.equal(existsSync(join(machineHome, ".claude", "rules", "git.md")), false);
  assert.equal(
    existsSync(join(machineHome, ".gemini", "config", "rules", "git.md")),
    false,
  );
});

test("a hand-written file in a provider directory is refused, not overwritten", () => {
  buildMachine();
  mkdirSync(join(machineHome, ".gemini"), { recursive: true });
  writeFileSync(join(machineHome, ".gemini", "GEMINI.md"), "hand written\n");

  assert.throws(
    () => writeOutput(machine, compileMachine()),
    (error: unknown) => {
      assert.ok(error instanceof OutputConflictError);
      assert.deepEqual(
        error.conflicts.map((conflict) => conflict.path),
        [".gemini/GEMINI.md"],
      );
      return true;
    },
  );
  // FR-6 reaches every provider directory: nothing was written anywhere.
  assert.equal(readFromHome(".gemini/GEMINI.md"), "hand written\n");
  assert.equal(existsSync(join(machineHome, ".claude", "CLAUDE.md")), false);
});

test("a machine target still refuses a path it does not declare", () => {
  buildMachine();
  // Inside a provider directory but beside what this tool writes, the directory itself,
  // a path in none of them, and the shape the manifest used before AINST-57.
  for (const path of [
    ".codex/auth.json",
    ".claude/settings.json",
    ".claude",
    "escape.md",
    "../escape.md",
    "../.gemini/GEMINI.md",
  ]) {
    assert.throws(
      () => writeOutput(machine, [{ path, content: "no\n" }]),
      /not a path this target writes/,
      `${path} was accepted`,
    );
  }
});

test("a repository target refuses a path outside its root", () => {
  assert.throws(
    () =>
      writeOutput(target, [
        { path: "../.gemini/GEMINI.md", content: "no\n" },
      ]),
    /not a path this target writes/,
  );
});

/*
 * The scope the manifest records. Reachable through the CLI only by a route that got
 * past the path guard in `src/target.ts` (an older manifest, a hand-edit, a directory
 * moved), so it is exercised here rather than there: it is this component's own
 * guarantee, and it is the one standing between a mistaken flag and a pruned repository.
 */

test("a machine run refuses a manifest a repository compile wrote", () => {
  buildMachine();
  // What a repository compile leaves: no scope field at all.
  const file = manifestOf(machine).file;
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(
    file,
    `${JSON.stringify({ version: MANIFEST_VERSION, generated: ["AGENTS.md"] })}\n`,
    "utf8",
  );
  const before = snapshot(machineHome);

  assert.throws(() => writeOutput(machine, compileMachine()), (error: unknown) => {
    assert.ok(error instanceof ManifestError);
    assert.match(error.message, /written by a compile of a repository/);
    return true;
  });
  assert.deepEqual(snapshot(machineHome), before);
});

test("a repository run refuses a manifest a machine compile wrote", () => {
  writeFileAt(MANIFEST_PATH, `${JSON.stringify({
    version: MANIFEST_VERSION,
    scope: "machine",
    generated: ["CLAUDE.md"],
  })}\n`);

  assert.throws(() => writeOutput(target, compile()), (error: unknown) => {
    assert.ok(error instanceof ManifestError);
    assert.match(error.message, /written by a machine-level compile/);
    return true;
  });
});

/*
 * The symlink guard (AINST-12). Every other guard in this component compares path
 * strings, and one symlinked directory defeats all of them at once: the write follows
 * the link into another tree, the manifest records the path as if it had not, and the
 * next run prunes a file somewhere else entirely. `init` has refused this shape since
 * AINST-7; these cover the compile half.
 */

test("a symlinked directory on the way to an output path refuses the whole run", () => {
  const elsewhere = join(scratch, `elsewhere-${nextTarget}`);
  mkdirSync(elsewhere, { recursive: true });
  mkdirSync(join(root, ".claude"), { recursive: true });
  symlinkSync(elsewhere, join(root, ".claude", "skills"));

  assert.throws(
    () => writeOutput(target, compile()),
    (error: unknown) => {
      assert.ok(error instanceof SymlinkedDirectoryError);
      assert.deepEqual(error.paths, [".claude/skills"]);
      assert.match(error.message, /Replace it with a real directory/);
      return true;
    },
  );

  // Nothing was written, here or on the other side of the link.
  assert.deepEqual(filesIn(elsewhere), []);
  assert.equal(existsSync(join(root, "AGENTS.md")), false);
});

test("a symlinked directory above a path only the manifest lists is refused too", () => {
  // The `...owned` half of the scan. A run that no longer produces a path can still be
  // about to delete one, and deleting through a link is the same escape as writing
  // through it.
  writeOutput(target, compile());
  const elsewhere = join(scratch, `stale-${nextTarget}`);
  mkdirSync(elsewhere, { recursive: true });

  // Drop the two fragments that reach `.opencode/`, so every path under it is one the
  // manifest still lists and this run no longer produces: deletes and nothing else.
  // Then put a link where they live, which only the `owned` half of the scan can see.
  rmSync(join(root, AUTHORING_AREA, "subagents", "critic.md"));
  rmSync(join(root, AUTHORING_AREA, "commands", "deploy.md"));
  rmSync(join(root, ".opencode"), { recursive: true, force: true });
  symlinkSync(elsewhere, join(root, ".opencode"));

  assert.ok(
    !compile().some((file) => file.path.startsWith(".opencode/")),
    "the run still produces an .opencode path, so this would not test `owned`",
  );
  assert.throws(
    () => writeOutput(target, compile()),
    (error: unknown) => {
      assert.ok(error instanceof SymlinkedDirectoryError);
      // The topmost link, not the deepest segment: everything below it is already
      // another tree, so naming more would be naming paths over there.
      assert.deepEqual(error.paths, [".opencode"]);
      return true;
    },
  );
});

test("two output files at one path stop the run rather than overwriting silently", () => {
  const twice = [
    { path: "AGENTS.md", content: "one" },
    { path: "AGENTS.md", content: "two" },
  ];

  assert.throws(
    () => planOutput(target, twice),
    /two output files were produced at AGENTS\.md/,
  );
});

test("a symlink at an output path itself is replaced, not refused", () => {
  // The distinction the guard has to keep: a link *at* a path this tool owns is an
  // ordinary case it already handles by replacing the link rather than writing through
  // it, and only a link *above* one is unanswerable.
  writeFileAt("elsewhere.md", "# Somewhere else\n");
  symlinkSync(join(root, "elsewhere.md"), join(root, "AGENTS.md"));
  writeFileAt(
    MANIFEST_PATH,
    `${JSON.stringify({ version: MANIFEST_VERSION, generated: ["AGENTS.md"] })}\n`,
  );

  writeOutput(target, compile());

  assert.match(read("AGENTS.md"), /# Git conventions/);
  assert.equal(read("elsewhere.md"), "# Somewhere else\n");
});

test("a manifest declaring an unknown scope is refused as corrupt", () => {
  writeFileAt(MANIFEST_PATH, `${JSON.stringify({
    version: MANIFEST_VERSION,
    scope: "elsewhere",
    generated: [],
  })}\n`);

  assert.throws(() => writeOutput(target, compile()), /neither "repository" nor "machine"/);
});

/*
 * Pruning across the root boundary, which is the guarantee `externalOutputPaths` was
 * chosen to buy (ADR-003) and which the current mapping can never exercise on its own,
 * since it always produces both external files. Driven here by handing the writer a file
 * list that omits one, the shape a future mapping change would take.
 */

test("an external destination the mapping stops producing is pruned", () => {
  buildMachine();
  writeOutput(machine, compileMachine());
  assert.ok(existsSync(join(machineHome, ".gemini", "GEMINI.md")));

  const withoutGemini = compileMachine().filter(
    (file) => file.path !== ".gemini/GEMINI.md",
  );
  const result = writeOutput(machine, withoutGemini);

  assert.deepEqual(result.deleted, [".gemini/GEMINI.md"]);
  assert.equal(existsSync(join(machineHome, ".gemini", "GEMINI.md")), false);
  assert.ok(!machineManifest().generated.includes(".gemini/GEMINI.md"));
  // The other one is untouched, so pruning across the boundary is per path.
  assert.ok(existsSync(join(machineHome, ".config", "opencode", "AGENTS.md")));
  // And the directory that held it survives: `~/.gemini` is not this target's to
  // remove, however empty the deletion left it (`removeEmptyAncestors`).
  assert.ok(existsSync(join(machineHome, ".gemini")));
  assert.ok(existsSync(machineHome));
});

/*
 * Where the empty-directory walk stops is the highest-consequence property it has, and
 * every stopping point is worth pinning rather than only the one the ordinary case
 * reaches. Driven by a file list that produces nothing at all, which is the furthest a
 * run can ever ask the walk to climb.
 */

test("a run that produces nothing prunes its output and no directory above it", () => {
  buildMachine();
  writeOutput(machine, compileMachine());

  const result = writeOutput(machine, []);

  assert.equal(result.deleted.length > 0, true);
  for (const surviving of [
    machineHome,
    join(machineHome, ".claude"),
    join(machineHome, ".claude", "rules"),
    join(machineHome, ".claude", "skills"),
    join(machineHome, ".gemini"),
    join(machineHome, ".config"),
    join(machineHome, ".config", "opencode"),
    join(machineHome, ".agents", "skills"),
    join(machineHome, ".gemini", "config"),
    join(machineHome, ".gemini", "config", "skills"),
    join(machineHome, ".config", "opencode", "agents"),
  ]) {
    assert.ok(existsSync(surviving), `${surviving} was removed`);
  }
  // Claude Code's directories are areas like every other provider's, so they stop the
  // walk too, and the manifest, now listing nothing, is still there to say so.
  assert.deepEqual(machineManifest().generated, []);
});

test("a run reports the directories a prune emptied, deepest first", () => {
  writeOutput(target, compile());

  const result = writeOutput(
    target,
    compile().filter((file) => !file.path.includes("/skills/")),
  );

  // The order is the order they were removed in, so a parent never precedes the child
  // whose removal emptied it.
  assert.deepEqual(result.removedDirectories, [
    ".agents/skills/deploy",
    ".agents/skills",
    ".claude/skills/deploy",
    ".claude/skills",
  ]);
  assert.equal(existsSync(join(root, ".claude", "skills")), false);
  // A run that removes no directory says so by reporting none, rather than by omission.
  assert.deepEqual(writeOutput(target, compile()).removedDirectories, []);
});

test("a repository target keeps its own root when its last output is pruned", () => {
  writeOutput(target, compile());

  writeOutput(target, []);

  assert.ok(existsSync(root));
  assert.equal(existsSync(join(root, "AGENTS.md")), false);
  assert.equal(existsSync(join(root, ".claude", "skills")), false);
});

/*
 * The external areas AINST-12 added. An area is a directory prefix rather than a literal
 * file name, which is a real widening of what a manifest can reach, so both halves of
 * the new guard are exercised: a skill directory below an area is ownable and prunable,
 * and the area itself is neither.
 */

test("an external skill directory is pruned, and the area holding it survives", () => {
  buildMachine();
  writeOutput(machine, compileMachine());

  const skill = join(machineHome, ".agents", "skills", "deploy");
  assert.ok(existsSync(join(skill, "SKILL.md")));

  const withoutSkill = compileMachine().filter(
    (file) => !file.path.startsWith(".agents/skills/"),
  );
  const result = writeOutput(machine, withoutSkill);

  assert.deepEqual(result.deleted, [".agents/skills/deploy/SKILL.md"]);
  assert.equal(existsSync(skill), false, "the emptied skill directory stayed");
  // The area itself is not the target's to remove, so the walk stops one level short.
  assert.ok(existsSync(join(machineHome, ".agents", "skills")));
});

test("a manifest naming the external area itself is refused, not just a path above it", () => {
  buildMachine();

  for (const entry of [
    ".agents/skills",
    ".agents/skills/../../.ssh/id_ed25519",
    ".agents",
    ".gemini/config",
    // A file beside Antigravity's three areas, which is what keeping them three narrow
    // prefixes protects: `~/.gemini/config/` also holds its configuration and credentials,
    // and one prefix covering all of it would make this entry ownable, and so prunable.
    ".gemini/config/config.json",
    // The same for Claude Code's and Codex's directories, which hold their settings and
    // credentials beside what this tool writes.
    ".claude/settings.json",
    ".claude/rules",
    ".codex/auth.json",
    // The form an earlier version recorded, which no longer names anything.
    "../.agents/skills/deploy/SKILL.md",
  ]) {
    writeMachineManifest([entry]);

    assert.throws(
      () => writeOutput(machine, compileMachine()),
      /is not a path this target writes/,
      `${entry} was accepted as ownable`,
    );
  }
});

/*
 * Antigravity's old global directories (AINST-53). On its first start agy moves
 * `~/.gemini/antigravity-cli/skills/` and `agents/` into `~/.gemini/config/` and leaves
 * symlinks in their place (`docs/PROVIDERS.md`, "Antigravity: machine-level paths"), so
 * a machine compiled before the move and then visited by agy carries a manifest naming
 * the old paths while the files live under the new ones. A prune of such an entry would
 * resolve through the link to the very file this run writes. It never gets that far: the
 * old directories are no longer areas this target declares, so the manifest is refused
 * before anything is written or removed. Were they still declared, the symlinked parent
 * would stop the run at the same point, which the test on a symlink above a path only
 * the manifest lists already pins.
 */

test("a manifest naming Antigravity's old directories is refused, even through agy's symlink", () => {
  buildMachine();
  writeOutput(machine, compileMachine());

  // The state agy's migration leaves: the files under `config/`, the old directories
  // symlinks onto them, and a manifest still recording the paths the files had.
  const gemini = join(machineHome, ".gemini");
  mkdirSync(join(gemini, "antigravity-cli"), { recursive: true });
  for (const kind of ["skills", "agents"]) {
    symlinkSync(join(gemini, "config", kind), join(gemini, "antigravity-cli", kind));
  }
  const generated = machineManifest().generated.map((path) =>
    path.replace(/^\.gemini\/config\/(skills|agents)\//, ".gemini/antigravity-cli/$1/"),
  );
  assert.ok(
    generated.includes(".gemini/antigravity-cli/skills/deploy/SKILL.md") &&
      generated.includes(".gemini/antigravity-cli/agents/critic/agent.md"),
    "the manifest does not name the old paths, so this would test nothing",
  );
  writeMachineManifest(generated);
  const before = snapshot(machineHome);

  assert.throws(() => writeOutput(machine, compileMachine()), (error: unknown) => {
    assert.ok(error instanceof ManifestError);
    assert.match(
      error.message,
      /lists "\.gemini\/antigravity-cli\/(skills|agents)\/[^"]+", which is not a path this target writes/,
    );
    return true;
  });

  // Nothing written and nothing removed, on either side of the links, the manifest
  // included, and the compiled files are where agy reads them.
  assert.deepEqual(snapshot(machineHome), before);
  assert.ok(existsSync(join(gemini, "config", "skills", "deploy", "SKILL.md")));
  assert.ok(existsSync(join(gemini, "config", "agents", "critic", "agent.md")));
});

test("a directory at an external destination is refused, naming where it is", () => {
  buildMachine();
  writeOutput(machine, compileMachine());
  rmSync(join(machineHome, ".gemini", "GEMINI.md"));
  mkdirSync(join(machineHome, ".gemini", "GEMINI.md"));

  assert.throws(() => writeOutput(machine, compileMachine()), (error: unknown) => {
    assert.ok(error instanceof ObstructedPathError);
    // Resolved, since this message asks somebody to go and remove the directory.
    assert.ok(
      error.message.includes(join(machineHome, ".gemini", "GEMINI.md")),
      error.message,
    );
    return true;
  });
});

test("a conflict in a provider directory names the file where it actually is", () => {
  buildMachine();
  mkdirSync(join(machineHome, ".gemini"), { recursive: true });
  writeFileSync(join(machineHome, ".gemini", "GEMINI.md"), "hand written\n", "utf8");

  assert.throws(() => writeOutput(machine, compileMachine()), (error: unknown) => {
    assert.ok(error instanceof OutputConflictError);
    assert.ok(
      error.message.includes(join(machineHome, ".gemini", "GEMINI.md")),
      error.message,
    );
    // The recorded form is what a caller matches on, so it stays relative there.
    assert.deepEqual(
      error.conflicts.map((conflict) => conflict.path),
      [".gemini/GEMINI.md"],
    );
    return true;
  });
});

/*
 * A provider directory a variable moved between two runs (ADR-007, as amended in
 * AINST-57). Every manifest entry names its directory rather than where it is, so without
 * the recorded locations the second run would take a file in the new place for one it
 * wrote, and overwrite or prune it there.
 */

test("a machine run refuses a manifest written while a provider directory was elsewhere", () => {
  buildMachine();
  writeOutput(machine, compileMachine());
  const moved = join(machineHome, "codex-elsewhere");
  mkdirSync(join(moved, "agents"), { recursive: true });
  writeFileSync(join(moved, "agents", "critic.toml"), "somebody else's\n", "utf8");
  const elsewhere = machineTarget(
    machine.root,
    locationsFor({ ...built.env, AGENT_INSTRUCTIONS_CODEX_DIR: moved }),
  );
  const before = snapshot(machineHome);

  assert.throws(() => writeOutput(elsewhere, compileTarget(elsewhere).files), (error: unknown) => {
    assert.ok(error instanceof ManifestError);
    assert.match(error.message, /records Codex's directory at .*\.codex, and this run finds it at/);
    assert.match(error.message, /AGENT_INSTRUCTIONS_CODEX_DIR/);
    return true;
  });
  assert.deepEqual(snapshot(machineHome), before);
});

/*
 * The symlink guard for the machine (AINST-57). A provider directory is checked from
 * itself down, and where it lies at its default under the home, from the home down, so a
 * symlinked `~/.config` is refused as it was while it was reached through `..`; one a
 * variable names is reached however its parents are.
 */

test("a symlinked provider directory refuses a machine run", () => {
  buildMachine();
  const elsewhere = join(scratch, `gemini-elsewhere-${nextMachine}`);
  mkdirSync(elsewhere, { recursive: true });
  symlinkSync(elsewhere, join(machineHome, ".gemini"));

  assert.throws(() => writeOutput(machine, compileMachine()), (error: unknown) => {
    assert.ok(error instanceof SymlinkedDirectoryError);
    assert.deepEqual(error.paths, [join(machineHome, ".gemini")]);
    return true;
  });
  assert.deepEqual(filesIn(elsewhere), []);
});

test("a symlinked parent counts only for a directory at its default", () => {
  buildMachine();
  const elsewhere = join(scratch, `config-elsewhere-${nextMachine}`);
  mkdirSync(elsewhere, { recursive: true });
  symlinkSync(elsewhere, join(machineHome, ".config"));

  assert.throws(() => writeOutput(machine, compileMachine()), (error: unknown) => {
    assert.ok(error instanceof SymlinkedDirectoryError);
    assert.deepEqual(error.paths, [join(machineHome, ".config")]);
    return true;
  });

  // Named by a variable, the same directory is somebody's deliberate choice of where it
  // lives, and its parents are how they chose to reach it.
  const named = machineTarget(
    machine.root,
    locationsFor({
      ...built.env,
      AGENT_INSTRUCTIONS_OPENCODE_DIR: join(machineHome, ".config", "opencode"),
    }),
  );
  writeOutput(named, compileTarget(named).files);
  assert.ok(existsSync(join(elsewhere, "opencode", "AGENTS.md")));
});

test("a symlinked manifest directory refuses a machine run before anything is read", () => {
  buildMachine();
  const elsewhere = join(scratch, `state-elsewhere-${nextMachine}`);
  mkdirSync(elsewhere, { recursive: true });
  mkdirSync(join(machineHome, ".local", "state"), { recursive: true });
  symlinkSync(elsewhere, join(machineHome, ".local", "state", "agent-instructions"));

  assert.throws(() => writeOutput(machine, compileMachine()), (error: unknown) => {
    assert.ok(error instanceof SymlinkedDirectoryError);
    assert.deepEqual(error.paths, [
      join(machineHome, ".local", "state", "agent-instructions"),
    ]);
    return true;
  });
  assert.deepEqual(filesIn(elsewhere), []);
});

test("a machine manifest without the record of its directories is refused as corrupt", () => {
  buildMachine();
  const file = manifestOf(machine).file;
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(
    file,
    `${JSON.stringify({ version: MANIFEST_VERSION, scope: "machine", generated: [] })}\n`,
    "utf8",
  );
  assert.throws(() => writeOutput(machine, compileMachine()), /records no directories/);

  writeMachineManifest([]);
  const recorded = JSON.parse(readFileSync(file, "utf8"));
  delete recorded.directories[".codex"];
  writeFileSync(file, `${JSON.stringify(recorded)}\n`, "utf8");
  assert.throws(
    () => writeOutput(machine, compileMachine()),
    /records no location for \.codex/,
  );
});

test("the machine manifest is put in place in one step, leaving nothing beside it", () => {
  buildMachine();
  writeOutput(machine, compileMachine());
  const directory = join(manifestOf(machine).file, "..");
  assert.deepEqual(readdirSync(directory), ["machine-manifest.json"]);
});
