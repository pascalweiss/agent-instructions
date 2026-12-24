import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";

import { AUTHORING_AREA, loadAuthoringArea } from "./fragments.ts";
import { initTarget, InitRefusedError } from "./init.ts";
import {
  COMPETING_ENTRY_FILES,
  UNWRITTEN_MACHINE_ENTRY_FILES,
} from "./onboarding-shape.ts";
import { manifestOf, MANIFEST_PATH, MANIFEST_VERSION } from "./output-writer.ts";
import { machineTarget, type MachineTarget } from "./target.ts";
import { onboard, onboardingTargets, read } from "./test-support/onboarding.ts";
import { makeScratchDir } from "./test-support/paths.ts";
import { filesIn, locationsFor } from "./test-support/targets.ts";

/*
 * What a target's scope decides about onboarding it (`src/onboarding-shape.ts`): the
 * entry files a repository refuses, and everything that differs for the machine.
 */

const scratch = makeScratchDir("onboarding-shape");
after(() => rmSync(scratch, { recursive: true, force: true }));

const { legacyRepo } = onboardingTargets(scratch);
let nextTarget = 0;

/*
 * The three entry files below are refused for one reason: each may duplicate, extend or
 * have drifted from `CLAUDE.md`, and init will not classify content on the user's
 * behalf (ADR-008, as amended for AINST-7).
 */
for (const competing of COMPETING_ENTRY_FILES) {
  test(`an existing ${competing} refuses the run, naming it`, () => {
    const target = legacyRepo();
    writeFileSync(join(target, ...competing.split("/")), "# Other\n\nText.\n", "utf8");
    const before = filesIn(target);

    assert.throws(
      () => onboard(target),
      (error: unknown) => {
        assert.ok(error instanceof InitRefusedError);
        assert.match(error.message, new RegExp(competing.replaceAll(".", "\\.")));
        assert.match(error.message, /CLAUDE\.md/);
        return true;
      },
    );
    assert.deepEqual(filesIn(target), before);
    assert.ok(!existsSync(join(target, AUTHORING_AREA)));
  });
}

/*
 * Onboarding a machine target (ADR-003). The scope reaches four decisions here
 * (`onboardingShape`): where the entry file and the rules files come from, which files
 * are refused rather than classified, whether the default rule is written, and which
 * other providers' global files the manifest has to claim before the first compile can
 * write them.
 *
 * Built in the test rather than committed as a fixture. It is `legacy-repo`'s two files
 * in a scratch home's Claude Code directory, beside an empty source, which is one line of
 * difference from a fixture that already exists, and the reason `test/fixtures/README.md`
 * gives for not adding a directory per case.
 */

/**
 * A hand-written Claude Code directory that predates this tool, inside a home of its
 * own, and the empty machine source it is onboarded into, beside the home.
 */
function legacyMachine(
  env: Record<string, string> = {},
): { home: string; root: string; target: MachineTarget } {
  const base = join(scratch, `machine-${(nextTarget += 1)}`);
  const home = join(base, "home");
  const claude = join(home, ".claude");
  const root = join(base, "source");
  mkdirSync(join(claude, "rules"), { recursive: true });
  mkdirSync(root, { recursive: true });
  writeFileSync(join(claude, "CLAUDE.md"), "# Global\n\nEvery session.\n", "utf8");
  writeFileSync(
    join(claude, "rules", "git.md"),
    "# Git\n\nMerge with --no-ff.\n",
    "utf8",
  );
  return {
    home,
    root,
    target: machineTarget(root, locationsFor({ HOME: home, ...env })),
  };
}

function manifestIn(target: MachineTarget): unknown {
  return JSON.parse(readFileSync(manifestOf(target).file, "utf8"));
}

function writeOutsideRoot(home: string, path: string, content: string): void {
  const absolute = join(home, ...path.split("/"));
  mkdirSync(join(absolute, ".."), { recursive: true });
  writeFileSync(absolute, content, "utf8");
}

test("a machine target migrates Claude Code's directory into its own source", () => {
  const { home, root, target } = legacyMachine();
  const before = filesIn(home);

  const result = initTarget(target);

  assert.deepEqual(result.fragments, [
    `${AUTHORING_AREA}/rules/core.md`,
    `${AUTHORING_AREA}/rules/git.md`,
  ]);
  assert.deepEqual(result.migrated, [".claude/CLAUDE.md", ".claude/rules/git.md"]);
  assert.deepEqual(result.claimed, []);
  // The default rule describes a repository, not the machine (ADR-012).
  assert.deepEqual(result.defaults, []);
  // The fragments are in the source and nothing in the home changed but the manifest,
  // which lives there rather than in the source (ADR-007, as amended in AINST-57).
  assert.deepEqual(
    filesIn(home).filter((path) => !path.startsWith(".local/")),
    before,
  );
  assert.equal(existsSync(join(root, ...MANIFEST_PATH.split("/"))), false);

  const area = loadAuthoringArea(root);
  assert.deepEqual(area.problems, []);
  assert.deepEqual(
    area.fragments.map((fragment) => [fragment.name, fragment.core]),
    [
      ["core", true],
      ["git", false],
    ],
  );
});

// Read from wherever Claude Code reads its directory, so one setting moves both
// (`docs/PROVIDERS.md`, "Machine-level paths: convergence").
test("a machine target migrates the Claude Code directory CLAUDE_CONFIG_DIR names", () => {
  const { home, target: atDefault } = legacyMachine();
  const elsewhere = join(home, "claude-elsewhere");
  mkdirSync(elsewhere, { recursive: true });
  writeFileSync(join(elsewhere, "CLAUDE.md"), "# Moved\n\nElsewhere.\n", "utf8");
  const target = machineTarget(
    atDefault.root,
    locationsFor({ HOME: home, CLAUDE_CONFIG_DIR: elsewhere }),
  );

  const result = initTarget(target);

  assert.deepEqual(result.migrated, [".claude/CLAUDE.md"]);
  assert.match(read(target.root, `${AUTHORING_AREA}/rules/core.md`), /Elsewhere\./);
  assert.deepEqual((manifestIn(target) as { directories: unknown }).directories, {
    ".claude": elsewhere,
    ".codex": join(home, ".codex"),
    ".gemini": join(home, ".gemini"),
    ".config/opencode": join(home, ".config", "opencode"),
    ".agents": join(home, ".agents"),
  });
});

// The machine manifest is not in the root, so a new root says nothing about whether the
// machine was onboarded from another one, and seeding over that manifest would forget
// every file it lists (ADR-007, as amended in AINST-57).
test("a machine target refuses when this machine has a manifest already", () => {
  const { root, target } = legacyMachine();
  initTarget(target);
  const second = join(root, "..", "second-source");
  mkdirSync(second, { recursive: true });
  const before = readFileSync(manifestOf(target).file, "utf8");

  assert.throws(
    () => initTarget(machineTarget(second, target.locations)),
    (error: unknown) => {
      assert.ok(error instanceof InitRefusedError);
      assert.match(error.message, /onboarded already/);
      assert.ok(error.message.includes(manifestOf(target).file), error.message);
      return true;
    },
  );
  assert.equal(existsSync(join(second, AUTHORING_AREA)), false);
  assert.equal(readFileSync(manifestOf(target).file, "utf8"), before);
});

// A machine source with an authoring area is usually a committed one, cloned onto this
// machine, so the repository's advice to delete an area without a manifest beside it
// would destroy the source here.
test("a machine source that has an area already is sent to compile, not told to delete it", () => {
  const { root, target } = legacyMachine();
  mkdirSync(join(root, AUTHORING_AREA, "rules"), { recursive: true });
  writeFileSync(join(root, AUTHORING_AREA, "rules", "core.md"), "---\ncore: true\n---\n\nX\n");

  assert.throws(
    () => initTarget(target),
    (error: unknown) => {
      assert.ok(error instanceof InitRefusedError);
      assert.match(error.message, /onboarded already/);
      assert.match(error.message, /git status shows the area as untracked/);
      assert.doesNotMatch(error.message, /interrupted init leaves behind/);
      return true;
    },
  );
});

// The same stance the repository case takes on a second entry file, in another
// provider's directory: what `~/.gemini/GEMINI.md` says that `CLAUDE.md` does not is a
// judgement this command will not make, and the first compile would overwrite the file
// outright (FR-6).
test("a machine target refuses another provider's global file that holds content", () => {
  const { home, root, target } = legacyMachine();
  writeOutsideRoot(home, ".gemini/GEMINI.md", "# Kept by hand\n");

  assert.throws(
    () => initTarget(target),
    (error: unknown) => {
      assert.ok(error instanceof InitRefusedError);
      // The resolved path, not the `.gemini/...` form the manifest records: a message
      // asking somebody to deal with a file has to name where it is.
      assert.ok(
        error.message.includes(join(home, ".gemini", "GEMINI.md")),
        error.message,
      );
      assert.match(error.message, /hold\(s\) content/);
      return true;
    },
  );

  // Refused before the first write, so the target is exactly as it was found.
  assert.equal(existsSync(join(root, AUTHORING_AREA)), false);
  assert.equal(read(home, ".gemini/GEMINI.md"), "# Kept by hand\n");
});

// The hazard `symlinkedSegments` exists for, one directory further out: `presence` does
// not follow the file it is given but does follow `.gemini` above it, so without this a
// dotfiles-managed machine would have the tool claim, write and later prune a file
// living in another tree, with no message ever naming that tree.
test("a machine target refuses a symlinked directory on the way to a destination", () => {
  const { home, root, target } = legacyMachine();
  mkdirSync(join(home, "..", "elsewhere"), { recursive: true });
  symlinkSync(join(home, "..", "elsewhere"), join(home, ".gemini"));

  assert.throws(
    () => initTarget(target),
    (error: unknown) => {
      assert.ok(error instanceof InitRefusedError);
      assert.match(error.message, /is a symlink/);
      // Resolved, like every other path a refusal asks somebody to go and deal with.
      assert.ok(error.message.includes(join(home, ".gemini")), error.message);
      return true;
    },
  );
  assert.equal(existsSync(join(root, AUTHORING_AREA)), false);
});

// What the first run on a real machine actually meets: the destinations are there, and
// empty, so there is nothing to lose and nothing to decide.
test("a machine target claims another provider's empty global file", () => {
  const { home, target } = legacyMachine();
  writeOutsideRoot(home, ".config/opencode/AGENTS.md", "\n");

  const result = initTarget(target);

  assert.deepEqual(result.claimed, [".config/opencode/AGENTS.md"]);
  assert.deepEqual(manifestIn(target), {
    version: MANIFEST_VERSION,
    scope: "machine",
    directories: {
      ".claude": join(home, ".claude"),
      ".codex": join(home, ".codex"),
      ".gemini": join(home, ".gemini"),
      ".config/opencode": join(home, ".config", "opencode"),
      ".agents": join(home, ".agents"),
    },
    generated: [".claude/CLAUDE.md", ".claude/rules/git.md", ".config/opencode/AGENTS.md"],
  });
});

// Antigravity's further global entry files (ADR-003). No compile writes them, so the
// first compile would neither overwrite nor notice one, and whatever it holds would keep
// reaching Antigravity beside the compiled rules.
for (const unwritten of UNWRITTEN_MACHINE_ENTRY_FILES) {
  test(`a machine target refuses ${unwritten} while it holds content`, () => {
    const { home, root, target } = legacyMachine();
    const relative = unwritten;
    writeOutsideRoot(home, relative, "# Kept by hand\n");

    assert.throws(
      () => initTarget(target),
      (error: unknown) => {
        assert.ok(error instanceof InitRefusedError);
        assert.ok(
          error.message.includes(join(home, ...relative.split("/"))),
          error.message,
        );
        assert.match(error.message, /hold\(s\) content/);
        return true;
      },
    );
    assert.equal(existsSync(join(root, AUTHORING_AREA)), false);
    assert.equal(read(home, relative), "# Kept by hand\n");
  });
}

// Only a plain empty file is left alone. A link to an empty file still points somewhere a
// message would not name, and the file behind it can fill up later, so the link is
// refused like one at a destination rather than passed over as empty.
test("a symlink at a further Antigravity entry file is refused, not passed over", () => {
  const { home, root, target } = legacyMachine();
  writeFileSync(join(home, "empty.md"), "", "utf8");
  mkdirSync(join(home, ".gemini", "config"), { recursive: true });
  symlinkSync(join(home, "empty.md"), join(home, ".gemini", "config", "AGENTS.md"));

  assert.throws(
    () => initTarget(target),
    (error: unknown) => {
      assert.ok(error instanceof InitRefusedError);
      assert.match(error.message, /is a symlink/);
      assert.doesNotMatch(error.message, /hold\(s\) content/);
      return true;
    },
  );
  assert.equal(existsSync(join(root, AUTHORING_AREA)), false);
});

// An empty one contributes nothing, so there is nothing to refuse. It is not claimed
// either, unlike an empty destination: nothing produces it, so a claim would only have
// the first compile prune it.
test("a machine target leaves an empty further Antigravity entry file alone", () => {
  const { home, target } = legacyMachine();
  for (const unwritten of UNWRITTEN_MACHINE_ENTRY_FILES) {
    writeOutsideRoot(home, unwritten, "\n");
  }

  const result = initTarget(target);

  assert.deepEqual(result.claimed, []);
  assert.deepEqual((manifestIn(target) as { generated: unknown }).generated, [
    ".claude/CLAUDE.md",
    ".claude/rules/git.md",
  ]);
  for (const unwritten of UNWRITTEN_MACHINE_ENTRY_FILES) {
    assert.equal(read(home, unwritten), "\n");
  }
});

/*
 * The three cases below each pin a guard that a mutation survived: removing the line
 * left the whole suite green. They are the shapes a real machine has and a scratch
 * directory does not, which is why nothing reached them by accident.
 */

// `holdsNothing` only calls a plain file empty. Without that, a link pointing at an
// empty file would be claimed, and the manifest would take ownership of a path in
// another tree, which a later prune would then delete there.
test("a symlink to an empty global file of another provider is refused, not claimed", () => {
  const { home, root, target } = legacyMachine();
  writeFileSync(join(home, "empty.md"), "", "utf8");
  mkdirSync(join(home, ".gemini"), { recursive: true });
  symlinkSync(join(home, "empty.md"), join(home, ".gemini", "GEMINI.md"));

  assert.throws(
    () => initTarget(target),
    (error: unknown) => {
      assert.ok(error instanceof InitRefusedError);
      assert.match(error.message, /is a symlink/);
      assert.doesNotMatch(error.message, /hold\(s\) content/);
      return true;
    },
  );
  assert.equal(existsSync(join(root, AUTHORING_AREA)), false);
});

// The same guard from the other side: without it `readFileSync` on the directory throws
// a bare EISDIR out of `initTarget`, naming neither the command nor what to do.
test("a directory at another provider's global file is refused as one, not as a filesystem error", () => {
  const { home, root, target } = legacyMachine();
  mkdirSync(join(home, ".gemini", "GEMINI.md"), { recursive: true });

  assert.throws(
    () => initTarget(target),
    (error: unknown) => {
      assert.ok(error instanceof InitRefusedError);
      assert.match(error.message, /is a directory/);
      return true;
    },
  );
  assert.equal(existsSync(join(root, AUTHORING_AREA)), false);
});

// `symlinkedSegments` checks the segments below the home and never the home itself,
// because the home is how every default is reached and a symlinked home is how plenty of
// machines are set up. Checking it would refuse every such machine.
test("a symlinked home directory is not mistaken for a symlinked destination", () => {
  const real = join(scratch, `real-home-${(nextTarget += 1)}`);
  mkdirSync(join(real, ".claude", "rules"), { recursive: true });
  writeFileSync(join(real, ".claude", "CLAUDE.md"), "# Global\n\nEvery session.\n", "utf8");
  const linkedHome = join(scratch, `linked-home-${(nextTarget += 1)}`);
  symlinkSync(real, linkedHome);
  const root = join(scratch, `linked-source-${nextTarget}`);
  mkdirSync(root, { recursive: true });

  const result = initTarget(machineTarget(root, locationsFor({ HOME: linkedHome })));

  assert.deepEqual(result.fragments, [`${AUTHORING_AREA}/rules/core.md`]);
  assert.ok(existsSync(join(root, AUTHORING_AREA)));
});
