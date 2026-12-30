import assert from "node:assert/strict";
import {
  chmodSync,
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
import { repositoryTarget } from "./target.ts";
import { onboardingTargets } from "./test-support/onboarding.ts";
import { makeScratchDir } from "./test-support/paths.ts";
import { isExecutableAt } from "./test-support/targets.ts";

/*
 * How hand-written skills, commands and subagents become fragments, and when they cannot
 * (`src/capability-migration.ts`). Driven through `init`, since the module writes nothing
 * itself, and every test on its own copy of `legacy-repo`.
 */

const scratch = makeScratchDir("capability-migration");
after(() => rmSync(scratch, { recursive: true, force: true }));

const { legacyRepo } = onboardingTargets(scratch);
let nextTarget = 0;

/*
 * Skills, commands and subagents a target already carries by hand (ADR-008, as amended in
 * AINST-26). Claude Code's own are migrated, so a project is complete after onboarding;
 * a symlinked one stays with its source; another provider's hand-placed file is reported.
 */

/** A hand-written `.claude/` with one of each capability kind, the shapes real ones take. */
function withCapabilities(target: string): void {
  const skill = join(target, ".claude", "skills", "deploy");
  mkdirSync(join(skill, "scripts"), { recursive: true });
  writeFileSync(
    join(skill, "SKILL.md"),
    "---\nname: deploy\ndescription: >-\n  Publishes a release,\n  start to finish.\n" +
      "allowed-tools: Bash(git tag:*)\nuser-invocable: true\n---\n\n# Deploy\n\nRun it.\n",
    "utf8",
  );
  writeFileSync(join(skill, "scripts", "release.sh"), "#!/bin/sh\n", "utf8");
  mkdirSync(join(target, ".claude", "commands"), { recursive: true });
  writeFileSync(
    join(target, ".claude", "commands", "ship.md"),
    "# Ship Command\n\nShips the current branch.\n\nMore detail.\n",
    "utf8",
  );
  mkdirSync(join(target, ".claude", "agents"), { recursive: true });
  writeFileSync(
    join(target, ".claude", "agents", "critic.md"),
    '---\nname: critic\ndescription: "Attacks a change"\ntools: Read, Grep\n' +
      "model: sonnet\n---\nYou attack.\n",
    "utf8",
  );
}

test("hand-written skills, commands and subagents become fragments", () => {
  const target = legacyRepo();
  withCapabilities(target);

  const result = initTarget(repositoryTarget(target));

  const fragment = (path: string) =>
    readFileSync(join(target, AUTHORING_AREA, path), "utf8");
  // Every key but name and description goes into the claude: block, verbatim; the
  // folded description becomes one line.
  assert.equal(
    fragment("skills/deploy.md"),
    "---\nkind: skill\ndescription: Publishes a release, start to finish.\nclaude:\n" +
      "  allowed-tools: Bash(git tag:*)\n  user-invocable: true\n---\n# Deploy\n\nRun it.\n",
  );
  assert.equal(
    fragment("skills/deploy/scripts/release.sh"),
    "#!/bin/sh\n",
  );
  assert.equal(
    fragment("subagents/critic.md"),
    "---\nkind: subagent\ndescription: Attacks a change\nclaude:\n" +
      "  tools: Read, Grep\n  model: sonnet\n---\nYou attack.\n",
  );
  // No frontmatter and no skill of its name: the description comes from the opening of
  // the text, as Claude Code's own fallback does (`docs/PROVIDERS.md`, "Claude Code:
  // skills"), and is reported.
  assert.match(fragment("commands/ship.md"), /^description: Ships the current branch\.$/m);
  assert.deepEqual(result.derived, [
    {
      fragmentPath: `${AUTHORING_AREA}/commands/ship.md`,
      description: "Ships the current branch.",
    },
  ]);

  // Claimed, so the first compile replaces the originals instead of refusing them, and
  // the originals themselves are untouched until then.
  for (const path of [
    ".claude/skills/deploy/SKILL.md",
    ".claude/skills/deploy/scripts/release.sh",
    ".claude/commands/ship.md",
    ".claude/agents/critic.md",
  ]) {
    assert.ok(result.migrated.includes(path), path);
  }
  assert.match(
    readFileSync(join(target, ".claude", "agents", "critic.md"), "utf8"),
    /^name: critic$/m,
  );
  assert.deepEqual(loadAuthoringArea(target).problems, []);
});

// AINST-58: a script the skill runs by path stays executable when it moves into the
// resource directory, and a plain file stays plain (ADR-010).
test("a skill's files keep their executable bit when init moves them", () => {
  const target = legacyRepo();
  withCapabilities(target);
  const skill = join(target, ".claude", "skills", "deploy");
  chmodSync(join(skill, "scripts", "release.sh"), 0o755);
  writeFileSync(join(skill, "notes.txt"), "plain\n", "utf8");
  chmodSync(join(skill, "notes.txt"), 0o644);

  initTarget(repositoryTarget(target));

  const resources = `${AUTHORING_AREA}/skills/deploy`;
  assert.equal(isExecutableAt(target, `${resources}/scripts/release.sh`), true);
  assert.equal(isExecutableAt(target, `${resources}/notes.txt`), false);
});

test("a symlinked skill stays with its source, and another provider's file is reported", () => {
  const target = legacyRepo();
  const elsewhere = join(scratch, `elsewhere-${(nextTarget += 1)}`);
  mkdirSync(elsewhere, { recursive: true });
  writeFileSync(
    join(elsewhere, "SKILL.md"),
    "---\nname: linked\ndescription: Installed.\n---\nBody.\n",
    "utf8",
  );
  mkdirSync(join(target, ".claude", "skills"), { recursive: true });
  symlinkSync(elsewhere, join(target, ".claude", "skills", "linked"));
  mkdirSync(join(target, ".opencode", "agents"), { recursive: true });
  writeFileSync(
    join(target, ".opencode", "agents", "critic.md"),
    "---\ndescription: Hand-written.\nmode: subagent\n---\nBody.\n",
    "utf8",
  );

  const result = initTarget(repositoryTarget(target));

  assert.deepEqual(result.external, [".claude/skills/linked"]);
  assert.ok(!result.migrated.some((path) => path.includes("linked")));
  assert.deepEqual(result.unmigrated, [{ path: ".opencode/agents", files: 1 }]);
  assert.equal(existsSync(join(target, AUTHORING_AREA, "skills", "linked.md")), false);
});

test("a skill whose declared name disagrees with its directory is refused", () => {
  const target = legacyRepo();
  mkdirSync(join(target, ".claude", "skills", "deploy"), { recursive: true });
  writeFileSync(
    join(target, ".claude", "skills", "deploy", "SKILL.md"),
    "---\nname: release\ndescription: Mismatched.\n---\nBody.\n",
    "utf8",
  );

  assert.throws(
    () => initTarget(repositoryTarget(target)),
    (error: unknown) =>
      error instanceof InitRefusedError &&
      /declares name "release", and its directory is named "deploy"/.test(error.message),
  );
  assert.equal(existsSync(join(target, AUTHORING_AREA)), false);
});

test("a skill directory without a SKILL.md is refused", () => {
  const target = legacyRepo();
  mkdirSync(join(target, ".claude", "skills", "empty"), { recursive: true });
  writeFileSync(join(target, ".claude", "skills", "empty", "notes.txt"), "x\n", "utf8");

  assert.throws(
    () => initTarget(repositoryTarget(target)),
    /\.claude\/skills\/empty is a skill directory with no SKILL\.md in it/,
  );
});
