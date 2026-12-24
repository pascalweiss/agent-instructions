import assert from "node:assert/strict";
import { existsSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";

import { AUTHORING_AREA, loadAuthoringArea } from "./fragments.ts";
import { InitRefusedError } from "./init.ts";
import {
  DEFAULT_RULE_PATH,
  onboard,
  onboardingTargets,
  read,
} from "./test-support/onboarding.ts";
import { makeScratchDir } from "./test-support/paths.ts";

/*
 * How `CLAUDE.md` and the rules files become fragments, and when they cannot
 * (`src/rule-migration.ts`). Driven through `init`, since the module writes nothing
 * itself, and every test on its own copy of `legacy-repo`.
 */

const scratch = makeScratchDir("rule-migration");
after(() => rmSync(scratch, { recursive: true, force: true }));

const { legacyRepo } = onboardingTargets(scratch);

test("CLAUDE.md becomes one core fragment and each rules file its own", () => {
  const target = legacyRepo();

  const result = onboard(target);

  assert.deepEqual(result.fragments, [
    `${AUTHORING_AREA}/rules/agent-instructions.md`,
    `${AUTHORING_AREA}/rules/core.md`,
    `${AUTHORING_AREA}/rules/git.md`,
    `${AUTHORING_AREA}/rules/testing.md`,
  ]);

  const area = loadAuthoringArea(target);
  assert.deepEqual(area.problems, []);
  assert.deepEqual(
    area.fragments.map((fragment) => [fragment.name, fragment.kind, fragment.core]),
    [
      ["agent-instructions", "rule", true],
      ["core", "rule", true],
      ["git", "rule", false],
      ["testing", "rule", false],
    ],
  );
});

test("a migrated fragment carries its original file's content verbatim", () => {
  const target = legacyRepo();

  onboard(target);

  const area = loadAuthoringArea(target);
  const git = area.fragments.find((fragment) => fragment.name === "git");
  assert.ok(git);
  assert.equal(git.body.trimStart(), read(target, ".claude/rules/git.md"));
});

test("a file in the rules directory that Claude Code never loads is left alone", () => {
  const target = legacyRepo();

  const result = onboard(target);

  assert.ok(!result.migrated.includes(".claude/rules/notes.txt"));
  assert.ok(existsSync(join(target, ".claude", "rules", "notes.txt")));
});

test("an empty source file produces no fragment but is still claimed", () => {
  const target = legacyRepo();
  writeFileSync(join(target, ".claude", "rules", "git.md"), "   \n", "utf8");

  const result = onboard(target);

  assert.deepEqual(result.fragments, [
    DEFAULT_RULE_PATH,
    `${AUTHORING_AREA}/rules/core.md`,
    `${AUTHORING_AREA}/rules/testing.md`,
  ]);
  // Claimed even so, or the first compile would refuse the file it just read.
  assert.ok(result.migrated.includes(".claude/rules/git.md"));
  // Reported, because the consequence of claiming it is that compile removes it.
  assert.deepEqual(result.empty, [".claude/rules/git.md"]);
  assert.deepEqual(loadAuthoringArea(target).problems, []);
});

test("a symlinked CLAUDE.md is refused rather than migrated through", () => {
  const target = legacyRepo();
  rmSync(join(target, "CLAUDE.md"));
  writeFileSync(join(target, "elsewhere.md"), "# Elsewhere\n\nText.\n", "utf8");
  symlinkSync("elsewhere.md", join(target, "CLAUDE.md"));

  assert.throws(
    () => onboard(target),
    (error: unknown) => {
      assert.ok(error instanceof InitRefusedError);
      assert.match(error.message, /symlink/);
      assert.match(error.message, /CLAUDE\.md/);
      return true;
    },
  );
  assert.ok(!existsSync(join(target, AUTHORING_AREA)));
});

test("a rules file named core.md is refused, since the entry fragment takes that name", () => {
  const target = legacyRepo();
  writeFileSync(join(target, ".claude", "rules", "core.md"), "# Core\n\nText.\n", "utf8");

  assert.throws(
    () => onboard(target),
    (error: unknown) => {
      assert.ok(error instanceof InitRefusedError);
      assert.match(error.message, /core\.md/);
      return true;
    },
  );
  assert.ok(!existsSync(join(target, AUTHORING_AREA)));
});

test("a source that opens with its own frontmatter survives the round trip", () => {
  const target = legacyRepo();
  const original = "---\ntitle: Git\n---\n\n# Scoped\n\nText.\n";
  writeFileSync(join(target, ".claude", "rules", "git.md"), original, "utf8");

  onboard(target);

  const area = loadAuthoringArea(target);
  assert.deepEqual(area.problems, []);
  const git = area.fragments.find((fragment) => fragment.name === "git");
  assert.ok(git);
  assert.equal(git.body.trimStart(), original);
});

/*
 * `paths:` is the one Claude Code mechanism a fragment has no field for. Migrating such
 * a rule keeps Claude's behaviour and makes it unconditional for the other three
 * providers, so it is refused for the same reason a second entry file is: this command
 * does not decide what a rule should mean (ADR-008, as amended for AINST-7).
 */
test("a rules file scoped with paths: frontmatter is refused, naming it", () => {
  const target = legacyRepo();
  writeFileSync(
    join(target, ".claude", "rules", "git.md"),
    "---\npaths:\n  - src/**\n---\n\n# Scoped\n\nText.\n",
    "utf8",
  );

  assert.throws(
    () => onboard(target),
    (error: unknown) => {
      assert.ok(error instanceof InitRefusedError);
      assert.match(error.message, /paths:/);
      assert.match(error.message, /\.claude\/rules\/git\.md/);
      return true;
    },
  );
  assert.ok(!existsSync(join(target, AUTHORING_AREA)));
});

/*
 * Every fragment this run writes lands in one directory, so on a case-insensitive
 * filesystem `CORE.md` and `core.md` are one file and the second write would silently
 * replace the entry file's whole content. Refused on either kind of filesystem, so the
 * command does not answer differently depending on where the repository sits.
 */
test("a rules file differing from the entry fragment only in case is refused", () => {
  const target = legacyRepo();
  writeFileSync(join(target, ".claude", "rules", "CORE.md"), "# Core\n\nText.\n", "utf8");

  assert.throws(
    () => onboard(target),
    (error: unknown) => {
      assert.ok(error instanceof InitRefusedError);
      assert.match(error.message, /CORE\.md/);
      return true;
    },
  );
  assert.ok(!existsSync(join(target, AUTHORING_AREA)));
});

/*
 * `readFileSync(path, "utf8")` never fails on an undecodable byte, it substitutes
 * U+FFFD. A Latin-1 source would therefore be migrated with its accented characters
 * replaced, into a fragment claiming to hold the original verbatim, which is FR-6's
 * failure reached by a decoder rather than by a delete.
 */
test("a source that is not valid UTF-8 is refused rather than mangled", () => {
  const target = legacyRepo();
  writeFileSync(
    join(target, ".claude", "rules", "git.md"),
    Buffer.from("# Latin\n\nCaf\xe9 r\xe8gles.\n", "latin1"),
  );

  assert.throws(
    () => onboard(target),
    (error: unknown) => {
      assert.ok(error instanceof InitRefusedError);
      assert.match(error.message, /not valid UTF-8/);
      assert.match(error.message, /\.claude\/rules\/git\.md/);
      return true;
    },
  );
  assert.ok(!existsSync(join(target, AUTHORING_AREA)));
});

/*
 * Migrated rather than refused, unlike `paths:` frontmatter: nothing is lost, since the
 * other three providers had no `AGENTS.md` to read before onboarding either. Reported,
 * so the dangling line is not first discovered in the compiled output (ADR-008).
 */
test("a @path import is migrated and reported rather than refused", () => {
  const target = legacyRepo();
  writeFileSync(
    join(target, "CLAUDE.md"),
    "@docs/conventions.md\n\n# Project\n\nClaude-specific extra.\n",
    "utf8",
  );

  const result = onboard(target);

  assert.deepEqual(result.imports, [
    { sourcePath: "CLAUDE.md", lines: ["@docs/conventions.md"] },
  ]);
  // Still migrated, and still verbatim: Claude Code goes on expanding the line.
  const area = loadAuthoringArea(target);
  const core = area.fragments.find((fragment) => fragment.name === "core");
  assert.ok(core);
  assert.match(core.body, /@docs\/conventions\.md/);
});

test("an ordinary source reports no imports", () => {
  assert.deepEqual(onboard(legacyRepo()).imports, []);
});
