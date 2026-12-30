import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";

import { DEFAULT_RULE_BODY, DEFAULT_RULE_NAME } from "./default-rule.ts";
import { AUTHORING_AREA, loadAuthoringArea } from "./fragments.ts";
import { InitRefusedError } from "./init.ts";
import {
  DEFAULT_RULE_PATH,
  onboard,
  onboardingTargets,
  read,
} from "./test-support/onboarding.ts";
import { makeScratchDir, repoRoot } from "./test-support/paths.ts";

const scratch = makeScratchDir("default-rule");
after(() => rmSync(scratch, { recursive: true, force: true }));

const { legacyRepo, bareRepo } = onboardingTargets(scratch);

// A repository onboarded before the default rule existed adds it by hand, from the copy in
// docs/GUIDE.md (ADR-012). That copy is held to what init actually writes rather than to the
// constant, so a change to either the text or the frontmatter around it shows up here.
test("docs/GUIDE.md quotes the default rule exactly as init writes it", () => {
  const target = bareRepo();
  onboard(target);
  const written = read(target, DEFAULT_RULE_PATH);

  const guide = readFileSync(join(repoRoot, "docs", "GUIDE.md"), "utf8");

  assert.ok(
    guide.includes("```markdown\n" + written + "```\n"),
    `docs/GUIDE.md has no markdown block holding ${AUTHORING_AREA}/rules/` +
      `${DEFAULT_RULE_NAME}.md as init writes it`,
  );
});

// The rule heads every managed repository's entry files, so it is the text most likely to
// tie the tool to one environment again. It names no orchestrator (AINST-51), and it no
// longer tells an agent without the tool to leave a fragment's output stale.
test("the default rule names no orchestrator", () => {
  assert.doesNotMatch(DEFAULT_RULE_BODY, /\bpods?\b|agentflow/i);
  assert.doesNotMatch(DEFAULT_RULE_BODY, /only the fragment/i);
});

/*
 * The default rule (ADR-012): the one fragment init writes rather than migrates, telling
 * every agent that the instruction files are compiled. It heads both entry files, so it
 * is core, and it never displaces anything the repository already says.
 */

test("the default rule is a core rule fragment carrying the agreed text", () => {
  const target = bareRepo();

  onboard(target);

  assert.equal(
    read(target, DEFAULT_RULE_PATH),
    `---\nkind: rule\ncore: true\n---\n\n${DEFAULT_RULE_BODY}`,
  );
  const area = loadAuthoringArea(target);
  assert.deepEqual(area.problems, []);
  assert.deepEqual(
    area.fragments.map((fragment) => [fragment.name, fragment.kind, fragment.core]),
    [[DEFAULT_RULE_NAME, "rule", true]],
  );
});

test("a migrated rules file of the default rule's name is kept, and no default is written", () => {
  const target = legacyRepo();
  writeFileSync(
    join(target, ".claude", "rules", `${DEFAULT_RULE_NAME}.md`),
    "# Ours\n\nThe repository's own words.\n",
    "utf8",
  );

  const result = onboard(target);

  assert.deepEqual(result.defaults, []);
  assert.equal(
    read(target, DEFAULT_RULE_PATH),
    "---\nkind: rule\ncore: false\n---\n\n# Ours\n\nThe repository's own words.\n",
  );
});

// One file on a case-insensitive filesystem, so writing the default as well would replace
// the migrated one there and leave two rules files of one name on Linux.
test("a migrated rules file differing from the default rule's name only in case is kept", () => {
  const target = legacyRepo();
  writeFileSync(
    join(target, ".claude", "rules", "Agent-Instructions.md"),
    "Ours, capitalised.\n",
    "utf8",
  );

  const result = onboard(target);

  assert.deepEqual(result.defaults, []);
  assert.ok(result.fragments.includes(`${AUTHORING_AREA}/rules/Agent-Instructions.md`));
  assert.equal(
    loadAuthoringArea(target).fragments.filter(
      (fragment) => fragment.name.toLowerCase() === DEFAULT_RULE_NAME,
    ).length,
    1,
  );
});

test("an empty rules file of the default rule's name gives way to the default", () => {
  const target = legacyRepo();
  writeFileSync(join(target, ".claude", "rules", `${DEFAULT_RULE_NAME}.md`), "\n", "utf8");

  const result = onboard(target);

  // Nothing was migrated out of it, so there is nothing for the default to displace.
  assert.deepEqual(result.empty, [`.claude/rules/${DEFAULT_RULE_NAME}.md`]);
  assert.deepEqual(result.defaults, [DEFAULT_RULE_PATH]);
  assert.match(read(target, DEFAULT_RULE_PATH), /^core: true$/m);
});

test("init on a managed repository leaves its rule of the default's name as it was", () => {
  const target = legacyRepo();
  onboard(target);
  const edited = "---\nkind: rule\ncore: true\n---\n\nReworded by the repository.\n";
  writeFileSync(join(target, ...DEFAULT_RULE_PATH.split("/")), edited, "utf8");

  assert.throws(() => onboard(target), InitRefusedError);
  assert.equal(read(target, DEFAULT_RULE_PATH), edited);
});
