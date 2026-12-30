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

import { DEFAULT_RULE_NAME } from "./default-rule.ts";
import { AUTHORING_AREA, loadAuthoringArea } from "./fragments.ts";
import { initTarget, InitRefusedError } from "./init.ts";
import { MANIFEST_PATH, MANIFEST_VERSION } from "./output-writer.ts";
import { repositoryTarget } from "./target.ts";
import {
  DEFAULT_RULE_PATH,
  onboard,
  onboardingTargets,
  read,
} from "./test-support/onboarding.ts";
import { makeScratchDir } from "./test-support/paths.ts";
import { filesIn } from "./test-support/targets.ts";

/*
 * The onboarding sequence itself (`src/init.ts`): what it refuses about the target as a
 * whole, that it changes no original file, and the manifest it seeds. What each step
 * decides is tested beside the module that decides it.
 */

const scratch = makeScratchDir("init");
after(() => rmSync(scratch, { recursive: true, force: true }));

const { legacyRepo, bareRepo } = onboardingTargets(scratch);
let nextTarget = 0;

test("init changes no original file, so the repository still reads as it did", () => {
  const target = legacyRepo();
  const before = new Map(
    filesIn(target).map((path) => [path, readFileSync(join(target, path), "utf8")]),
  );

  onboard(target);

  for (const [path, content] of before) {
    assert.equal(readFileSync(join(target, path), "utf8"), content, path);
  }
});

test("the manifest claims every path the migration read from", () => {
  const target = legacyRepo();

  const result = onboard(target);

  assert.deepEqual(result.migrated, [
    "CLAUDE.md",
    ".claude/rules/git.md",
    ".claude/rules/testing.md",
  ]);
  assert.deepEqual(JSON.parse(read(target, MANIFEST_PATH)), {
    version: MANIFEST_VERSION,
    // Sorted by the Output Writer, which owns the manifest's shape.
    generated: [".claude/rules/git.md", ".claude/rules/testing.md", "CLAUDE.md"],
  });
});

test("a repository with nothing to migrate is onboarded with the default rule alone", () => {
  const target = bareRepo();

  const result = onboard(target);

  assert.deepEqual(result.fragments, [DEFAULT_RULE_PATH]);
  assert.deepEqual(result.defaults, [DEFAULT_RULE_PATH]);
  assert.deepEqual(result.migrated, []);
  assert.deepEqual(
    loadAuthoringArea(target).fragments.map((fragment) => fragment.name),
    [DEFAULT_RULE_NAME],
  );
  assert.deepEqual(JSON.parse(read(target, MANIFEST_PATH)), {
    version: MANIFEST_VERSION,
    generated: [],
  });
});

test("a second init refuses rather than overwriting the authoring area", () => {
  const target = legacyRepo();
  onboard(target);
  const before = filesIn(target);

  assert.throws(() => onboard(target), InitRefusedError);
  assert.deepEqual(filesIn(target), before);
});

test("a target that is not a directory is refused rather than created", () => {
  const missing = join(scratch, `absent-${(nextTarget += 1)}`, "deeper");

  assert.throws(
    () => onboard(missing),
    (error: unknown) => {
      assert.ok(error instanceof InitRefusedError);
      assert.match(error.message, /is not a directory/);
      return true;
    },
  );
  // The whole point: a mistyped path must not become a new tree with an empty area.
  assert.ok(!existsSync(missing));
});

test("a symlinked rules directory is refused, since its files live elsewhere", () => {
  const target = legacyRepo();
  const outside = join(scratch, `outside-${(nextTarget += 1)}`);
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(outside, "shared.md"), "# Shared\n\nText.\n", "utf8");
  rmSync(join(target, ".claude", "rules"), { recursive: true });
  symlinkSync(outside, join(target, ".claude", "rules"));

  assert.throws(
    () => onboard(target),
    (error: unknown) => {
      assert.ok(error instanceof InitRefusedError);
      assert.match(error.message, /symlink/);
      return true;
    },
  );
  assert.ok(!existsSync(join(target, AUTHORING_AREA)));
});

/*
 * The link one level up is the one a plain `lstat` on the rules directory cannot see,
 * because it does not follow the path it is given but does follow everything above it.
 * Left unrefused, the manifest would claim `.claude/rules/*.md` for files that really
 * live elsewhere, and a later prune would delete them there.
 */
test("a symlinked .claude is refused too, not only a symlinked rules directory", () => {
  const target = legacyRepo();
  const outside = join(scratch, `outside-claude-${(nextTarget += 1)}`, "rules");
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(outside, "shared.md"), "# Shared\n\nText.\n", "utf8");
  rmSync(join(target, ".claude"), { recursive: true });
  symlinkSync(join(outside, ".."), join(target, ".claude"));

  assert.throws(
    () => onboard(target),
    (error: unknown) => {
      assert.ok(error instanceof InitRefusedError);
      assert.match(error.message, /is a symlink/);
      assert.match(error.message, /^ {2}\.claude$/m);
      return true;
    },
  );
  assert.ok(!existsSync(join(target, AUTHORING_AREA)));
});

test("something other than a directory at the authoring area path is named as such", () => {
  const target = legacyRepo();
  writeFileSync(join(target, AUTHORING_AREA), "not a directory\n", "utf8");

  assert.throws(
    () => onboard(target),
    (error: unknown) => {
      assert.ok(error instanceof InitRefusedError);
      assert.match(error.message, /not a directory/);
      // Not the "already onboarded" message: compile cannot help with this one.
      assert.doesNotMatch(error.message, /use compile/);
      return true;
    },
  );
});

test("an area left by an interrupted init says so, rather than sending compile at it", () => {
  const target = legacyRepo();
  mkdirSync(join(target, AUTHORING_AREA, "rules"), { recursive: true });
  writeFileSync(
    join(target, AUTHORING_AREA, "rules", "core.md"),
    "---\nkind: rule\ncore: true\n---\n\n# Half\n",
    "utf8",
  );

  assert.throws(
    () => onboard(target),
    (error: unknown) => {
      assert.ok(error instanceof InitRefusedError);
      assert.match(error.message, /interrupted init/);
      assert.doesNotMatch(error.message, /use compile/);
      return true;
    },
  );
});

test("a target with no skills or subagents reports none", () => {
  const result = initTarget(repositoryTarget(legacyRepo()));

  assert.deepEqual(result.unmigrated, []);
});
