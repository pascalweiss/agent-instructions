import assert from "node:assert/strict";
import { chmodSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";

import {
  AUTHORING_AREA,
  fragmentsOfKind,
  loadAuthoringArea,
  MissingAuthoringAreaError,
  type AuthoringArea,
  type Fragment,
} from "./fragments.ts";
import { fixturesRoot, makeScratchDir } from "./test-support/paths.ts";

function load(fixture: string): AuthoringArea {
  return loadAuthoringArea(join(fixturesRoot, fixture));
}

function sourcePaths(fragments: readonly Fragment[]): string[] {
  return fragments.map((fragment) => fragment.sourcePath);
}

function problemText(area: AuthoringArea): string {
  return area.problems.map((problem) => problem.message).join("\n");
}

function byPath(area: AuthoringArea, sourcePath: string): Fragment {
  const fragment = area.fragments.find((f) => f.sourcePath === sourcePath);
  assert.ok(fragment, `no fragment loaded at ${sourcePath}`);
  return fragment;
}

// AC 1: a fixture with several valid kind: rule fragments, mixed core, with
// and without tags, comes back correctly parsed.
test("every valid rule fragment in the sample area loads with its fields intact", () => {
  const area = load("sample-repo");
  const rules = fragmentsOfKind(area, "rule");

  assert.deepEqual(problemText(area), "");
  assert.deepEqual(sourcePaths(rules), [
    "example.md",
    "rules/block-tags.md",
    "rules/defaults.md",
    "rules/git.md",
  ]);

  const inlined = byPath(area, "example.md");
  assert.equal(inlined.core, true);
  assert.deepEqual(inlined.tags, []);
  assert.match(inlined.body, /# Example fragment/);

  const pointed = byPath(area, "rules/git.md");
  assert.equal(pointed.core, false);
  assert.deepEqual(pointed.tags, ["git", "workflow"]);

  const blockTags = byPath(area, "rules/block-tags.md");
  assert.deepEqual(blockTags.tags, ["release", "infrastructure"]);
});

// AC 2: manifest.json is never a fragment.
test("manifest.json is skipped, as is any other non-markdown file", () => {
  const area = load("sample-repo");

  assert.equal(problemText(area), "");
  for (const fragment of area.fragments) {
    assert.ok(fragment.sourcePath.endsWith(".md"));
  }
  assert.ok(!sourcePaths(area.fragments).includes("manifest.json"));
  assert.ok(!sourcePaths(area.fragments).includes("notes.txt"));
});

// AC 3: a malformed fragment is reported by name, without crashing and without taking
// its valid neighbours with it.
test("a malformed fragment is named in a problem and its valid neighbour still loads", () => {
  const area = load("malformed-area");

  assert.deepEqual(sourcePaths(area.fragments), ["valid.md"]);

  const reported = problemText(area);
  for (const broken of [
    "no-frontmatter.md",
    "unterminated.md",
    "unknown-key.md",
    "unknown-kind.md",
    "bad-core.md",
    "empty-body.md",
    "core-on-skill.md",
    "subagent-no-description.md",
    "description-on-rule.md",
    "block-on-rule.md",
    "bad-blocks.md",
    ".md",
    "...md",
    "..md",
  ]) {
    assert.match(reported, new RegExp(broken.replace(".", "\\.")));
  }
  // `bad-blocks.md` is two problems, one per line an author has to change.
  assert.equal(area.problems.length, 15);
});

// ADR-009: a block is checked against both mappings at load time, and every problem in it
// names the file and the line, the same way a frontmatter error does.
test("every problem in a fragment's provider blocks is reported with its line", () => {
  const area = load("malformed-area");
  const reported = area.problems
    .filter((problem) => problem.sourcePaths.includes("bad-blocks.md"))
    .map((problem) => problem.message);

  assert.equal(reported.length, 2);
  assert.match(reported[0] ?? "", /^bad-blocks\.md, line 5: the claude: block sets name/);
  assert.match(
    reported[1] ?? "",
    /^bad-blocks\.md, line 9: the codex: and opencode: blocks both set metadata, differently/,
  );
});

// A file whose whole name is the extension leaves nothing to name the fragment with,
// and would otherwise compile to `.claude/rules/.md`, which no provider loads.
test("a file with nothing before its extension is refused, not compiled to a dot-file", () => {
  const area = load("malformed-area");
  const problem = area.problems.find((p) => p.sourcePaths.includes(".md"));

  assert.ok(problem, ".md was not reported");
  assert.match(problem.message, /nothing before its \.md extension/);
  assert.ok(
    !area.fragments.some((f) => f.name === ""),
    "a fragment with an empty name reached the caller",
  );
});

// `..` is a path segment meaning a directory, and a Skill puts a fragment's name in a
// directory position, so joining it would silently climb out of that directory.
test("a file named after a path segment is refused, not joined into an escape", () => {
  const area = load("malformed-area");

  // Both halves, and each says what would actually have happened: `..` climbs out of
  // the directory, `.` collapses onto it.
  const climbing = area.problems.find((p) => p.sourcePaths.includes("...md"));
  assert.ok(climbing, "...md was not reported");
  assert.match(climbing.message, /a file outside the directory it belongs in/);

  const collapsing = area.problems.find((p) => p.sourcePaths.includes("..md"));
  assert.ok(collapsing, "..md was not reported");
  assert.match(collapsing.message, /the directory it belongs in rather than to a file/);

  assert.ok(
    !area.fragments.some((f) => f.name === ".." || f.name === "."),
    "a fragment named after a path segment reached the caller",
  );
});

/*
 * A backslash is legal in a POSIX file name and never legal in one of this tool's
 * output paths, so it belongs with the two names above. It gets a scratch area rather
 * than a committed fixture: a file whose name carries a backslash is a checkout hazard
 * on a platform where it is the separator, and the point here is the loader's answer,
 * not the fixture.
 */
test("a name carrying a path separator is refused as an authoring problem", () => {
  const scratch = makeScratchDir("fragments-backslash");
  after(() => rmSync(scratch, { recursive: true, force: true }));

  const area = join(scratch, AUTHORING_AREA);
  mkdirSync(area, { recursive: true });
  writeFileSync(
    join(area, "back\\slash.md"),
    "---\nkind: skill\ndescription: A probe.\n---\n\nBody.\n",
    "utf8",
  );

  const loaded = loadAuthoringArea(scratch);

  assert.deepEqual(loaded.fragments, []);
  assert.equal(loaded.problems.length, 1);
  assert.match(loaded.problems[0]?.message ?? "", /a backslash is a path separator/);
});

/*
 * Names that differ only in case are one file on a case-insensitive filesystem and two
 * elsewhere, so the pair has to be refused rather than compiled into a target whose
 * output depends on where it was checked out. The fixture puts them in different
 * directories on purpose: in one directory macOS would not let both exist.
 */
test("two names differing only in case are a collision, not two fragments", () => {
  const area = load("collision-area");
  const problem = area.problems.find((p) =>
    p.sourcePaths.includes("skills/sub/Deploy.md"),
  );

  assert.ok(problem, "the case-differing pair was not reported");
  assert.match(problem.message, /differ only in case/);
  assert.ok(
    !area.fragments.some((f) => f.name.toLowerCase() === "deploy"),
    "one of a case-colliding pair was compiled anyway",
  );
});

/*
 * The other half of the same problem, and the one that is invisible in a file listing:
 * two spellings of the same character that render identically. macOS folds them, so the
 * pair is one file there and two anywhere else. Built in a scratch area rather than
 * committed, because what is being tested is which bytes are in the file name, and that
 * is exactly what a checkout is free to change.
 */
test("two names differing only in Unicode normalization are a collision too", () => {
  const scratch = makeScratchDir("fragments-nfc");
  after(() => rmSync(scratch, { recursive: true, force: true }));

  const skills = join(scratch, AUTHORING_AREA, "skills");
  mkdirSync(join(skills, "sub"), { recursive: true });
  const body = (which: string) =>
    `---\nkind: skill\ndescription: ${which}.\n---\n\nBody.\n`;
  writeFileSync(join(skills, `caf\u00e9.md`), body("NFC"), "utf8");
  writeFileSync(join(skills, "sub", `cafe\u0301.md`), body("NFD"), "utf8");

  const area = loadAuthoringArea(scratch);

  assert.deepEqual(area.fragments, []);
  assert.equal(area.problems.length, 1);
  assert.match(
    area.problems[0]?.message ?? "",
    /differ only in Unicode normalization/,
  );
});

test("a malformed fragment's problem names the file and the line inside it", () => {
  const area = load("malformed-area");
  const problem = area.problems.find((p) =>
    p.sourcePaths.includes("unknown-key.md"),
  );

  assert.ok(problem, "unknown-key.md was not reported");
  assert.match(problem.message, /^unknown-key\.md, line 3: /);
  assert.match(problem.message, /"priority"/);
});

// AC 4: a skill, command or subagent fragment is recognized and set aside, not treated
// as an error and not handed to the Rule Compiler.
//
// AINST-10 AC 1 is the same assertion read the other way round: all four kinds come out
// of one authoring area in one pass, so no kind needs an authoring area of its own.
test("the other three kinds load without error and are not among the rules", () => {
  const area = load("sample-repo");

  assert.equal(problemText(area), "");
  assert.deepEqual(sourcePaths(fragmentsOfKind(area, "skill")), [
    "skills/deploy.md",
  ]);
  assert.deepEqual(sourcePaths(fragmentsOfKind(area, "command")), [
    "commands/deploy.md",
  ]);
  assert.deepEqual(sourcePaths(fragmentsOfKind(area, "subagent")), [
    "subagents/critic.md",
  ]);

  for (const rule of fragmentsOfKind(area, "rule")) {
    assert.equal(rule.kind, "rule");
  }
});

// AINST-10: the description reaches the caller for the two kinds that require it, and
// is genuinely absent everywhere it is optional or refused. AINST-12 renders it into
// each provider's own frontmatter, so arriving here is the whole of this ticket's job.
test("a skill's and a subagent's description reach the loaded fragment", () => {
  const area = load("sample-repo");

  assert.match(
    byPath(area, "skills/deploy.md").description ?? "",
    /Publishes a release/,
  );
  assert.match(
    byPath(area, "subagents/critic.md").description ?? "",
    /Attacks a change adversarially/,
  );

  // Optional for a command, and refused for a rule, so neither carries one here.
  assert.equal(byPath(area, "commands/deploy.md").description, undefined);
  for (const rule of fragmentsOfKind(area, "rule")) {
    assert.equal(rule.description, undefined, `${rule.sourcePath} has one`);
  }
});

// The three refusals AINST-10 adds, each named by file and by line the way every other
// frontmatter problem already is.
test("a fragment refused for its kind's own rules is reported by file and line", () => {
  const area = load("malformed-area");

  for (const [file, pattern] of [
    ["core-on-skill.md", /core has no meaning for a kind: skill fragment/],
    ["subagent-no-description.md", /must carry a description/],
    ["description-on-rule.md", /description has no meaning for a kind: rule/],
  ] as const) {
    const problem = area.problems.find((p) => p.sourcePaths.includes(file));
    assert.ok(problem, `${file} was not reported`);
    assert.match(problem.message, pattern);
    assert.match(problem.message, new RegExp(`^${file.replace(".", "\\.")}, line \\d+: `));
  }

  assert.ok(
    !area.fragments.some((f) => f.sourcePath === "core-on-skill.md"),
    "a refused fragment still reached the caller",
  );
});

// AC 5: core and kind both default correctly when omitted.
test("a fragment with no frontmatter fields gets kind rule and core false", () => {
  const defaults = byPath(load("sample-repo"), "rules/defaults.md");

  assert.equal(defaults.kind, "rule");
  assert.equal(defaults.core, false);
  assert.deepEqual(defaults.tags, []);
});

// AC 6: an authoring area that exists but holds no fragments loads as an empty set.
test("an empty authoring area loads successfully rather than failing", () => {
  const area = load("empty-area");

  assert.deepEqual(area.fragments, []);
  assert.deepEqual(area.problems, []);
  assert.deepEqual(fragmentsOfKind(area, "rule"), []);
});

// AC 7: two fragments deriving the same output path are refused at load time, with
// both source fragments named.
test("two rule fragments deriving the same name are both refused and both named", () => {
  const area = load("collision-area");

  assert.deepEqual(sourcePaths(area.fragments), ["rules/unaffected.md"]);

  const problem = area.problems.find((p) => p.sourcePaths.includes("rules/git.md"));
  assert.ok(problem, "the identically-named pair was not reported");
  assert.deepEqual([...problem.sourcePaths].sort(), [
    "rules/git.md",
    "shared/git.md",
  ]);
  assert.match(problem.message, /rules\/git\.md/);
  assert.match(problem.message, /shared\/git\.md/);
});

// AINST-13 requires a command and its corresponding skill to share a name, so the
// uniqueness check must be per kind and name together, never on the name alone.
test("a skill and a command sharing a name is not a collision", () => {
  const area = load("sample-repo");

  assert.equal(problemText(area), "");
  assert.equal(byPath(area, "skills/deploy.md").name, "deploy");
  assert.equal(byPath(area, "commands/deploy.md").name, "deploy");
});

test("subdirectories are organization only and do not reach a fragment's name", () => {
  const area = load("sample-repo");

  assert.equal(byPath(area, "rules/git.md").name, "git");
  assert.equal(byPath(area, "example.md").name, "example");
});

test("a fragment's kind comes from its frontmatter, never from the directory holding it", () => {
  // `skills/deploy.md` is only a skill because its frontmatter says so; nothing here
  // reads the directory name. A fragment is free to sit anywhere under the area.
  const area = load("sample-repo");

  assert.equal(byPath(area, "skills/deploy.md").kind, "skill");
  assert.equal(byPath(area, "subagents/critic.md").kind, "subagent");
});

test("fragment order is stable across repeated loads of the same area", () => {
  const first = sourcePaths(load("sample-repo").fragments);
  const second = sourcePaths(load("sample-repo").fragments);

  assert.deepEqual(first, second);
  assert.deepEqual([...first].sort(), first);
});

test("a fragment carries an absolute path pointing at the file it was read from", () => {
  const area = load("sample-repo");
  const fragment = byPath(area, "rules/git.md");

  assert.equal(area.root, join(fixturesRoot, "sample-repo", AUTHORING_AREA));
  assert.equal(fragment.absolutePath, join(area.root, "rules", "git.md"));
});

// A missing area is not the same case as an empty one: AINST-7 turns this into a
// message naming `init`, which a bare ENOENT could not carry.
test("a target with no authoring area raises a named error, not a filesystem error", () => {
  let caught: unknown;
  try {
    loadAuthoringArea(join(fixturesRoot, "no-such-repo"));
  } catch (error) {
    caught = error;
  }

  assert.ok(caught instanceof MissingAuthoringAreaError);
  assert.match(caught.expectedPath, /no-such-repo/);
  assert.match(caught.expectedPath, /\.agent-instructions$/);
});

/*
 * Resource directories (ADR-010): a directory beside a fragment with the same base name
 * holds a skill's supporting files. Built in a scratch area, since what these check is
 * the loader's reading of a tree, including bytes no committed text fixture should hold.
 */

function resourceArea(name: string): string {
  const scratch = makeScratchDir(name);
  after(() => rmSync(scratch, { recursive: true, force: true }));
  mkdirSync(join(scratch, AUTHORING_AREA, "skills", "deploy", "scripts"), {
    recursive: true,
  });
  writeFileSync(
    join(scratch, AUTHORING_AREA, "skills", "deploy.md"),
    "---\nkind: skill\ndescription: Deploys.\n---\n\nRun scripts/release.sh.\n",
  );
  writeFileSync(
    join(scratch, AUTHORING_AREA, "skills", "deploy", "scripts", "release.sh"),
    "#!/bin/sh\necho release\n",
  );
  return scratch;
}

test("a skill's resource directory is read, text as text and bytes as bytes", () => {
  const scratch = resourceArea("fragments-resources");
  const dir = join(scratch, AUTHORING_AREA, "skills", "deploy");
  writeFileSync(join(dir, "logo.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0x00]));
  // A Markdown file in a resource directory is a resource, never a fragment.
  writeFileSync(join(dir, "reference.md"), "---\nkind: rule\n---\nNot a fragment.\n");

  const area = loadAuthoringArea(scratch);

  assert.deepEqual(area.problems, []);
  assert.deepEqual(sourcePaths(area.fragments), ["skills/deploy.md"]);
  const [deploy] = area.fragments;
  assert.deepEqual(
    deploy?.resources.map((resource) => resource.path),
    ["logo.png", "reference.md", "scripts/release.sh"],
  );
  assert.equal(deploy?.resources[2]?.content, "#!/bin/sh\necho release\n");
  assert.ok(deploy?.resources[0]?.content instanceof Uint8Array);
});

// AINST-58: the owner's execute bit is read with each file, since every copy keeps it.
test("a resource records whether its source is executable", () => {
  const scratch = resourceArea("fragments-resources-mode");
  const dir = join(scratch, AUTHORING_AREA, "skills", "deploy");
  chmodSync(join(dir, "scripts", "release.sh"), 0o755);
  writeFileSync(join(dir, "notes.txt"), "plain\n");
  chmodSync(join(dir, "notes.txt"), 0o644);

  const [deploy] = loadAuthoringArea(scratch).fragments;

  assert.deepEqual(
    deploy?.resources.map(({ path, executable }) => ({ path, executable })),
    [
      { path: "notes.txt", executable: false },
      { path: "scripts/release.sh", executable: true },
    ],
  );
});

test("a resource directory beside a fragment that is not a skill is refused", () => {
  const scratch = makeScratchDir("fragments-resources-rule");
  after(() => rmSync(scratch, { recursive: true, force: true }));
  mkdirSync(join(scratch, AUTHORING_AREA, "git"), { recursive: true });
  writeFileSync(join(scratch, AUTHORING_AREA, "git.md"), "---\n---\nA rule.\n");
  writeFileSync(join(scratch, AUTHORING_AREA, "git", "notes.txt"), "notes\n");

  const area = loadAuthoringArea(scratch);

  assert.match(problemText(area), /git\.md is kind: rule and has a resource directory/);
  assert.deepEqual(area.fragments, []);
});

test("a SKILL.md at the top of a resource directory is refused, a nested one is not", () => {
  const scratch = resourceArea("fragments-resources-skillmd");
  const dir = join(scratch, AUTHORING_AREA, "skills", "deploy");
  writeFileSync(join(dir, "scripts", "SKILL.md"), "an example, not the skill\n");
  assert.deepEqual(loadAuthoringArea(scratch).problems, []);

  writeFileSync(join(dir, "SKILL.md"), "a second source for the skill\n");
  assert.match(
    problemText(loadAuthoringArea(scratch)),
    /resource directory holds a SKILL\.md, which the compiler writes/,
  );
});

// Legal in a file name on macOS and Linux, and a separator in an output path, where the
// Output Writer would refuse it as a wiring error naming no fragment.
test("a resource whose path holds a backslash is refused, naming the fragment", () => {
  const scratch = resourceArea("fragments-resources-backslash");
  const dir = join(scratch, AUTHORING_AREA, "skills", "deploy");
  writeFileSync(join(dir, "scripts", "a\\b.sh"), "#!/bin/sh\n");
  assert.match(
    problemText(loadAuthoringArea(scratch)),
    /skills\/deploy\.md: scripts\/a\\b\.sh in its resource directory has a backslash/,
  );
});

test("a symlink in or as a resource directory is refused", () => {
  const scratch = resourceArea("fragments-resources-link");
  const dir = join(scratch, AUTHORING_AREA, "skills", "deploy");
  symlinkSync(join(dir, "scripts", "release.sh"), join(dir, "linked.sh"));
  assert.match(
    problemText(loadAuthoringArea(scratch)),
    /linked\.sh in its resource directory is a symlink/,
  );

  rmSync(dir, { recursive: true });
  mkdirSync(join(scratch, "elsewhere"));
  symlinkSync(join(scratch, "elsewhere"), dir);
  assert.match(
    problemText(loadAuthoringArea(scratch)),
    /resource directory is a symlink, which is refused/,
  );
});
