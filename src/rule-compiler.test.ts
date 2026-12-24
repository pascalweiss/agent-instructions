import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import {
  fragmentsOfKind,
  loadAuthoringArea,
  type Fragment,
} from "./fragments.ts";
import {
  AGENTS_FILE,
  AGENTS_RULES_DIR,
  CLAUDE_ENTRY_FILE,
  CLAUDE_RULES_DIR,
  CODEX_DEFAULT_DOC_BYTES,
  CODEX_RECOMMENDED_DOC_BYTES,
  compileRules,
  repositoryOutputFiles,
  ruleNotes,
  ruleWarnings,
  type CompiledRules,
} from "./rule-compiler.ts";
import { textOf } from "./test-support/content.ts";
import { fixturesRoot } from "./test-support/paths.ts";

/** A constructed fragment, for cases the committed fixtures do not need to cover. */
function fragment(overrides: Partial<Fragment> & { name: string }): Fragment {
  return {
    sourcePath: `rules/${overrides.name}.md`,
    absolutePath: `/nowhere/rules/${overrides.name}.md`,
    kind: "rule",
    core: false,
    tags: [],
    blocks: [],
    resources: [],
    body: `\n# ${overrides.name}\n\nBody of ${overrides.name}.\n`,
    ...overrides,
  };
}

function compileFixture(name: string): {
  rules: Fragment[];
  compiled: CompiledRules;
} {
  const area = loadAuthoringArea(join(fixturesRoot, name));
  assert.deepEqual(area.problems, [], "the fixture must load cleanly");
  const rules = fragmentsOfKind(area, "rule");
  return { rules, compiled: compileRules(rules) };
}

/**
 * The body as it sits in the fixture file itself, read independently of the parser:
 * everything after the closing delimiter line.
 */
function bodyOnDisk(absolutePath: string): string {
  const lines = readFileSync(absolutePath, "utf8").split("\n");
  const closing = lines.findIndex(
    (line, index) => index > 0 && line.trim() === "---",
  );
  assert.notEqual(closing, -1, `${absolutePath} has no closing delimiter`);
  return lines.slice(closing + 1).join("\n");
}

function byName(fragments: readonly Fragment[], name: string): Fragment {
  const found = fragments.find((f) => f.name === name);
  assert.ok(found, `no rule fragment named ${name}`);
  return found;
}

// AC 1: the entry file holds every core fragment's body and nothing else.
test("CLAUDE.md is the core fragments and never mentions a rules file", () => {
  const { rules, compiled } = compileFixture("sample-repo");

  assert.match(compiled.claudeEntry, /# Example fragment/);
  for (const rule of rules.filter((f) => !f.core)) {
    // A plain substring search, not a regex: the needle is a file name, and a name
    // like `c++` would otherwise be compiled as a pattern rather than matched.
    assert.ok(
      !compiled.claudeEntry.includes(rule.name),
      `${rule.name} must not appear in CLAUDE.md, not even as a path`,
    );
  }
  assert.doesNotMatch(compiled.claudeEntry, /\.claude\/rules/);
});

// AC 2: every core: false fragment is its own rules file, its body unchanged apart
// from the blank lines around it.
test("every non-core fragment becomes a rules file with its body intact", () => {
  const { rules, compiled } = compileFixture("sample-repo");

  assert.deepEqual(
    compiled.claudeRules.map((rule) => rule.name),
    ["block-tags", "defaults", "git"],
  );

  for (const rule of compiled.claudeRules) {
    const source = byName(rules, rule.name);
    const expected = `${bodyOnDisk(source.absolutePath).trim()}\n`;
    assert.equal(rule.content, expected, `${rule.name} differs from its source`);
    assert.equal(rule.sourcePath, source.sourcePath);
  }
});

// AC 3: AGENTS.md is every rule inline, core first, then the rules files in order.
test("AGENTS.md inlines every rule, core fragments first", () => {
  const { compiled } = compileFixture("sample-repo");

  const expected = [compiled.claudeEntry, ...compiled.claudeRules.map((r) => r.content)]
    .join("\n");
  assert.equal(compiled.agents, expected);

  const positions = ["# Example fragment", "# Block-style tags", "# Defaults", "# Git conventions"]
    .map((heading) => compiled.agents.indexOf(heading));
  assert.ok(positions.every((p) => p !== -1), "every body is present");
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b));
});

// AC 4: the output paths are the two entry files and one rules file per fragment,
// nothing else. The type has no room for a symlink, so this is about names only.
test("repository output is AGENTS.md, CLAUDE.md and one file per rules fragment", () => {
  const { compiled } = compileFixture("sample-repo");
  const files = repositoryOutputFiles(compiled);

  assert.deepEqual(
    files.map((file) => file.path),
    [
      AGENTS_FILE,
      CLAUDE_ENTRY_FILE,
      `${CLAUDE_RULES_DIR}/block-tags.md`,
      `${CLAUDE_RULES_DIR}/defaults.md`,
      `${CLAUDE_RULES_DIR}/git.md`,
      `${AGENTS_RULES_DIR}/example.md`,
      `${AGENTS_RULES_DIR}/block-tags.md`,
      `${AGENTS_RULES_DIR}/defaults.md`,
      `${AGENTS_RULES_DIR}/git.md`,
    ],
  );
  assert.ok(files.every((file) => !/GEMINI\.md$/i.test(file.path)));
});

/*
 * ADR-011: Antigravity reads only so much of any one rule file (`docs/PROVIDERS.md`,
 * "Antigravity: limits"), so every rule also goes to its directory as a file of its own,
 * loaded at session start by its frontmatter.
 */

test("every rule becomes an always-on Antigravity file, the core ones included", () => {
  const { compiled } = compileFixture("sample-repo");
  const files = repositoryOutputFiles(compiled);
  const example = files.find((file) => file.path === `${AGENTS_RULES_DIR}/example.md`);

  assert.ok(example);
  assert.match(textOf(example.content), /^---\ntrigger: always_on\n---\n# Example fragment/);
  // Byte for byte the rule Claude Code gets, below the frontmatter.
  const git = files.find((file) => file.path === `${AGENTS_RULES_DIR}/git.md`);
  const claudeGit = files.find((file) => file.path === `${CLAUDE_RULES_DIR}/git.md`);
  assert.equal(
    textOf(git?.content).replace(/^---\ntrigger: always_on\n---\n/, ""),
    textOf(claudeGit?.content),
  );
});

test("rules beyond a provider's limit are a warning that names the limit", () => {
  const big = (name: string, core: boolean) =>
    fragment({ name, core, body: "x".repeat(70_000) + "\n" });
  const compiled = compileRules([big("a", true), big("b", false), big("c", false), big("d", false)]);
  const warnings = ruleWarnings(compiled);

  assert.equal(warnings.length, 2);
  assert.match(warnings[0] ?? "", /AGENTS\.md is 28000[0-9] bytes, more than .* 262144 lets Codex read/);
  assert.match(warnings[0] ?? "", /project_doc_max_bytes/);
  assert.match(warnings[1] ?? "", /Antigravity loads about 60000/);
  // The tool names no orchestrator in what it ships (AINST-51).
  for (const warning of warnings) assert.doesNotMatch(warning, /\bpods?\b|agentflow/i);
  assert.deepEqual(ruleWarnings(compileFixture("sample-repo").compiled), []);
});

// AINST-61: a size the recommended setting covers is a fact about the reading machine,
// so it is a note, and only a size past that setting is a warning.
test("an AGENTS.md the recommended Codex setting covers is a note, not a warning", () => {
  const ofSize = (bytes: number) =>
    compileRules([fragment({ name: "a", body: "x".repeat(bytes - 1) + "\n" })]);
  const codexWarnings = (bytes: number) =>
    ruleWarnings(ofSize(bytes)).filter((warning) => warning.includes("Codex"));

  assert.deepEqual(ruleNotes(ofSize(CODEX_DEFAULT_DOC_BYTES)), []);

  for (const bytes of [CODEX_DEFAULT_DOC_BYTES + 1, CODEX_RECOMMENDED_DOC_BYTES]) {
    const [note, ...rest] = ruleNotes(ofSize(bytes));
    assert.deepEqual(rest, []);
    assert.ok(note?.includes(`AGENTS.md is ${bytes} bytes`));
    assert.match(note ?? "", /project_doc_max_bytes = 262144/);
    assert.match(note ?? "", /the compiled output is correct/);
    // The default as a figure is what read as "Codex truncates this file".
    assert.doesNotMatch(note ?? "", /32768/);
    assert.deepEqual(codexWarnings(bytes), []);
  }

  assert.deepEqual(ruleNotes(ofSize(CODEX_RECOMMENDED_DOC_BYTES + 1)), []);
  assert.equal(codexWarnings(CODEX_RECOMMENDED_DOC_BYTES + 1).length, 1);
});

// AC 5: the rendering is a pure function of its input.
test("compiling the same fragments twice renders byte-identical output", () => {
  const first = compileFixture("sample-repo");
  const second = compileFixture("sample-repo");

  assert.deepEqual(second.compiled, first.compiled);
  assert.deepEqual(
    repositoryOutputFiles(second.compiled),
    repositoryOutputFiles(first.compiled),
  );
});

test("output follows the order the fragments arrive in, in every file", () => {
  const a = fragment({ name: "a" });
  const b = fragment({ name: "b" });
  const c = fragment({ name: "c", core: true });
  const d = fragment({ name: "d", core: true });

  const compiled = compileRules([b, d, a, c]);

  assert.deepEqual(compiled.claudeRules.map((r) => r.name), ["b", "a"]);
  assert.equal(compiled.claudeEntry, "# d\n\nBody of d.\n\n# c\n\nBody of c.\n");
  assert.equal(
    compiled.agents,
    "# d\n\nBody of d.\n\n# c\n\nBody of c.\n\n# b\n\nBody of b.\n\n# a\n\nBody of a.\n",
  );
});

// AC 6: no fragments is valid input and renders empty entry files.
test("an empty set of rules renders empty entry files and no rules file", () => {
  const { compiled } = compileFixture("empty-area");

  assert.equal(compiled.claudeEntry, "");
  assert.equal(compiled.agents, "");
  assert.deepEqual(compiled.claudeRules, []);
  assert.deepEqual(
    repositoryOutputFiles(compiled).map((file) => file.path),
    [AGENTS_FILE, CLAUDE_ENTRY_FILE],
  );
});

test("a fragment of another kind is a wiring error, not silently skipped", () => {
  const skill = fragment({ name: "deploy", kind: "skill", sourcePath: "skills/deploy.md" });

  assert.throws(() => compileRules([skill]), /skills\/deploy\.md, which is kind: skill/);
});

// `normalizeBody`'s own cases live beside it in `src/rendering.test.ts`, since AINST-12
// exported it for the second compiler. This is the Rule Compiler's own stake in it: that
// a rules file's content is the normalized body and not the raw one.
test("a rules file holds the normalized body, not what the parser handed over", () => {
  const messy = fragment({
    name: "messy",
    body: "\n\n  \n# Messy\n\nBody.\n\n\n",
  });

  assert.equal(
    compileRules([messy]).claudeRules[0]?.content,
    "# Messy\n\nBody.\n",
  );
});
