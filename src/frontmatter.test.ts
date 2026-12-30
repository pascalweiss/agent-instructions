import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DEFAULT_CORE,
  DEFAULT_KIND,
  FrontmatterError,
  parseFragmentFile,
} from "./frontmatter.ts";

/** Builds a fragment file from its frontmatter lines, with a body that is never empty. */
function fragment(...frontmatterLines: string[]): string {
  return ["---", ...frontmatterLines, "---", "", "Body.", ""].join("\n");
}

/**
 * Asserts the content is rejected, and hands the error back so a test can also assert
 * on the line it names. `assert.throws` returns nothing, so the error is caught here.
 */
function rejects(content: string, expected: RegExp): FrontmatterError {
  let caught: unknown;
  try {
    parseFragmentFile(content);
  } catch (error) {
    caught = error;
  }

  assert.ok(
    caught instanceof FrontmatterError,
    `expected a FrontmatterError, got ${String(caught)}`,
  );
  assert.match(caught.message, expected);
  return caught;
}

// Which fields go together depends on the kind, so the two shapes are shown separately:
// a rule may ask for `core` and may never carry a `description`, while a skill must
// carry one and may not ask for `core: true`.
test("every field a rule may carry is read", () => {
  const parsed = parseFragmentFile(
    fragment("kind: rule", "core: true", "tags: [a, b]"),
  );

  assert.equal(parsed.frontmatter.kind, "rule");
  assert.equal(parsed.frontmatter.core, true);
  assert.equal(parsed.frontmatter.description, undefined);
  assert.deepEqual(parsed.frontmatter.tags, ["a", "b"]);
});

test("every field a skill may carry is read", () => {
  const parsed = parseFragmentFile(
    fragment("kind: skill", "description: Publishes a release.", "tags: [a, b]"),
  );

  assert.equal(parsed.frontmatter.kind, "skill");
  assert.equal(parsed.frontmatter.core, false);
  assert.equal(parsed.frontmatter.description, "Publishes a release.");
  assert.deepEqual(parsed.frontmatter.tags, ["a", "b"]);
});

test("kind and core take their documented defaults when omitted", () => {
  const parsed = parseFragmentFile(fragment());

  assert.equal(parsed.frontmatter.kind, DEFAULT_KIND);
  assert.equal(parsed.frontmatter.kind, "rule");
  assert.equal(parsed.frontmatter.core, DEFAULT_CORE);
  assert.equal(parsed.frontmatter.core, false);
  assert.deepEqual(parsed.frontmatter.tags, []);
});

test("tags are accepted inline and as indented entries alike", () => {
  const inline = parseFragmentFile(fragment("tags: [git, workflow]"));
  const block = parseFragmentFile(
    fragment("tags:", "  - git", "  - workflow"),
  );

  assert.deepEqual(inline.frontmatter.tags, ["git", "workflow"]);
  assert.deepEqual(block.frontmatter.tags, inline.frontmatter.tags);
});

test("an empty inline list and quoted entries both parse", () => {
  assert.deepEqual(parseFragmentFile(fragment("tags: []")).frontmatter.tags, []);
  assert.deepEqual(
    parseFragmentFile(fragment(`tags: ["a", 'b']`)).frontmatter.tags,
    ["a", "b"],
  );
});

test("comments and blank lines inside the frontmatter are ignored", () => {
  const parsed = parseFragmentFile(
    fragment("# why this fragment exists", "", "kind: command"),
  );

  assert.equal(parsed.frontmatter.kind, "command");
});

test("the body is everything below the closing delimiter, verbatim", () => {
  const parsed = parseFragmentFile(
    ["---", "kind: rule", "---", "", "# Title", "", "Prose.", ""].join("\n"),
  );

  assert.equal(parsed.body, "\n# Title\n\nProse.\n");
});

test("a --- line inside the body does not end the frontmatter a second time", () => {
  const parsed = parseFragmentFile(
    ["---", "kind: rule", "---", "", "Above.", "", "---", "", "Below.", ""].join(
      "\n",
    ),
  );

  assert.match(parsed.body, /Above\./);
  assert.match(parsed.body, /Below\./);
});

test("a file that does not open with --- is rejected at line 1", () => {
  const error = rejects("# No frontmatter\n", /must open with ---/);
  assert.equal(error.line, 1);
});

test("an unterminated frontmatter block is rejected", () => {
  rejects("---\nkind: rule\n\n# Body\n", /never closed/);
});

test("an unknown key is rejected by name", () => {
  const error = rejects(fragment("priority: high"), /unknown frontmatter key/);
  assert.match(error.message, /"priority"/);
  assert.equal(error.line, 2);
});

test("an unknown kind is rejected rather than treated as a rule", () => {
  const error = rejects(fragment("kind: hook"), /kind must be one of/);
  assert.match(error.message, /"hook"/);
  assert.match(error.message, /rule, skill, command, subagent/);
});

test("a non-boolean core is rejected, including YAML's yes", () => {
  rejects(fragment("core: yes"), /must be true or false/);
  rejects(fragment("core: 1"), /must be true or false/);
});

test("tags that are not a list are rejected", () => {
  rejects(fragment("tags: git"), /tags must be a list/);
});

test("a repeated key is rejected rather than last-one-wins", () => {
  rejects(fragment("kind: rule", "kind: skill"), /kind is set more than once/);
  rejects(
    fragment("core: true", "core: false"),
    /core is set more than once/,
  );
  rejects(fragment("tags: [a]", "tags: [b]"), /tags is set more than once/);
  rejects(
    fragment("kind: command", "description: One.", "description: Two."),
    /description is set more than once/,
  );
});

test("a line that is neither a key nor a list entry is rejected", () => {
  rejects(fragment("just some prose"), /expected a "key: value" line/);
});

test("a list entry with no key above it is rejected", () => {
  rejects(fragment("- orphan"), /before any key/);
});

test("a list entry after a scalar key does not silently attach to it", () => {
  rejects(fragment("kind: rule", "- orphan"), /before any key/);
});

test("a fragment with no body is rejected, and the line points past the frontmatter", () => {
  const error = rejects(
    "---\nkind: rule\n---\n\n",
    /has no body below its frontmatter/,
  );
  assert.equal(error.line, 3);
});

test("every error message carries the line it was found on", () => {
  const error = rejects(
    fragment("kind: rule", "", "# comment", "priority: high"),
    /unknown frontmatter key/,
  );

  assert.equal(error.line, 5);
  assert.match(error.message, /^line 5: /);
});

// AINST-10 AC 3: `core` is a placement flag for Claude Code's entry file, and no
// provider loads a Skill, Command or Subagent at session start, so there is no entry
// file for one to be placed in (ADR-005).
test("core: true is rejected on every kind that is not a rule", () => {
  for (const kind of ["skill", "command", "subagent"]) {
    const error = rejects(
      fragment(`kind: ${kind}`, "core: true", "description: Something."),
      /core has no meaning for a kind: /,
    );
    assert.match(error.message, new RegExp(`kind: ${kind} fragment`));
    // The message has to say what to do instead, not only that the field is refused.
    assert.match(error.message, /kind: rule fragment/);
    assert.equal(error.line, 3, `${kind} did not point at the core: line`);
  }
});

test("core: false is accepted on a non-rule kind, since it asks for nothing", () => {
  const parsed = parseFragmentFile(
    fragment("kind: skill", "core: false", "description: Something."),
  );

  assert.equal(parsed.frontmatter.core, false);
});

// The reason this rule is checked after the whole block rather than where the line is
// read: `kind` is free to come second, and the refusal must still land on `core`.
test("core: true is rejected just as well when kind comes after it", () => {
  const error = rejects(
    fragment("core: true", "kind: subagent", "description: Something."),
    /core has no meaning/,
  );

  assert.equal(error.line, 2);
});

// AINST-10 AC 2: a Skill and a Subagent are invoked rather than auto-loaded, and on
// every provider the description is what decides whether the invocation happens.
test("a skill or subagent without a description is rejected, not compiled blank", () => {
  for (const kind of ["skill", "subagent"]) {
    const error = rejects(
      fragment(`kind: ${kind}`),
      /must carry a description/,
    );
    assert.match(error.message, new RegExp(`kind: ${kind} fragment`));
    // Nothing in the frontmatter to point at, so the line is the closing `---`.
    assert.equal(error.line, 3, `${kind} reported the wrong line`);
  }
});

test("a command needs no description, because it is invoked by its name", () => {
  const without = parseFragmentFile(fragment("kind: command"));
  const with_ = parseFragmentFile(
    fragment("kind: command", "description: Deploys."),
  );

  assert.equal(without.frontmatter.description, undefined);
  assert.equal(with_.frontmatter.description, "Deploys.");
});

// The mirror of the `core` rule: a rule is concatenated into an entry file as prose and
// no provider reads a description there.
test("a description on a rule is rejected, explicitly and by default", () => {
  const explicit = rejects(
    fragment("kind: rule", "description: Refused."),
    /description has no meaning for a kind: rule fragment/,
  );
  assert.equal(explicit.line, 3);

  // No `kind` at all, so the default applies and the refusal has to apply with it.
  const byDefault = rejects(
    fragment("description: Refused."),
    /description has no meaning for a kind: rule fragment/,
  );
  assert.equal(byDefault.line, 2);
});

test("an empty description is rejected rather than read as a present one", () => {
  rejects(fragment("kind: skill", "description:"), /description is empty/);
  rejects(fragment("kind: skill", `description: ""`), /description is empty/);
  // Quoted whitespace is as empty as nothing at all, and is the spelling that would
  // otherwise slip through and compile a skill nothing can match against.
  rejects(fragment("kind: skill", `description: "   "`), /description is empty/);
  rejects(fragment("kind: skill", `description: '\t'`), /description is empty/);
});

// A description is prose, so the tags helper's "first and last character are the same
// quote" rule would quietly take a character off each end of a real sentence.
test("a description that opens with a quote must close with it, unambiguously", () => {
  rejects(
    fragment("kind: skill", `description: "Deploys a release.`),
    /opens with " and never closes with it/,
  );
  const error = rejects(
    fragment("kind: skill", `description: "Skills" matter, and so do "Commands"`),
    /wrapped in " and contains another one/,
  );
  assert.equal(error.line, 3);

  // An unwrapped description keeps every quote it contains, since nothing is stripped.
  const kept = parseFragmentFile(
    fragment("kind: skill", `description: Deploys the "main" branch.`),
  );
  assert.equal(kept.frontmatter.description, `Deploys the "main" branch.`);
});

// YAML's block scalars would otherwise be read as the description itself, and the
// continuation line reported as an unexpected key line further down the file.
test("a multi-line description indicator is refused where the author wrote it", () => {
  for (const indicator of [">", "|", ">-", "|+"]) {
    const error = rejects(
      fragment("kind: skill", `description: ${indicator}`),
      /description must be one line/,
    );
    assert.match(error.message, new RegExp(`"\\${indicator[0]}`));
    assert.equal(error.line, 3, `${indicator} reported the wrong line`);
  }
});

test("a description is unquoted, and keeps a colon of its own", () => {
  const quoted = parseFragmentFile(
    fragment("kind: skill", `description: "Deploys: the whole chain."`),
  );
  const bare = parseFragmentFile(
    fragment("kind: skill", "description: Deploys: the whole chain."),
  );

  assert.equal(quoted.frontmatter.description, "Deploys: the whole chain.");
  assert.equal(bare.frontmatter.description, quoted.frontmatter.description);
});

/*
 * Provider blocks (ADR-009). The parser collects a block's lines and checks how it is
 * framed; splitting it into entries depends on the file it lands in, which the mappings
 * decide (`src/capability-compiler.ts`).
 */

test("a provider block is collected, dedented, with the line each came from", () => {
  const parsed = parseFragmentFile(
    fragment(
      "kind: skill",
      "description: Deploys.",
      "claude:",
      "  disable-model-invocation: true",
      "",
      "  metadata:",
      "    owner: release",
      "tags: [a]",
    ),
  );

  assert.deepEqual(parsed.frontmatter.tags, ["a"]);
  assert.equal(parsed.frontmatter.blocks.length, 1);
  const [block] = parsed.frontmatter.blocks;
  assert.equal(block?.provider, "claude");
  assert.equal(block?.line, 4);
  assert.deepEqual(block?.lines, [
    { text: "disable-model-invocation: true", line: 5 },
    { text: "", line: 6 },
    { text: "metadata:", line: 7 },
    { text: "  owner: release", line: 8 },
  ]);
});

test("every provider has a block of its own, in the order written", () => {
  const parsed = parseFragmentFile(
    fragment(
      "kind: skill",
      "description: Deploys.",
      "opencode:",
      "  license: MIT",
      "codex:",
      "  x: 1",
      "antigravity:",
      "  y: 2",
      "claude:",
      "  z: 3",
    ),
  );

  assert.deepEqual(
    parsed.frontmatter.blocks.map((block) => block.provider),
    ["opencode", "codex", "antigravity", "claude"],
  );
});

test("a fragment without a block has none, and loads exactly as before", () => {
  const parsed = parseFragmentFile(fragment("kind: skill", "description: Deploys."));

  assert.deepEqual(parsed.frontmatter.blocks, []);
});

test("a value on the provider key's own line is refused", () => {
  const error = rejects(
    fragment("kind: skill", "description: Deploys.", "claude: true"),
    /takes an indented block/,
  );
  assert.equal(error.line, 4);
});

test("an empty block is refused, naming its key", () => {
  const error = rejects(
    fragment("kind: skill", "description: Deploys.", "claude:", "tags: [a]"),
    /the claude: block holds nothing/,
  );
  assert.equal(error.line, 4);
});

test("a block indented with a tab is refused", () => {
  rejects(
    fragment("kind: skill", "description: Deploys.", "claude:", "\tmodel: x"),
    /indented with a tab/,
  );
});

test("a block line indented less than its first line is refused", () => {
  const error = rejects(
    fragment("kind: skill", "description: Deploys.", "claude:", "    a: 1", "  b: 2"),
    /indented less than the block's first line/,
  );
  assert.equal(error.line, 6);
});

test("a provider block written twice is refused", () => {
  rejects(
    fragment(
      "kind: skill",
      "description: Deploys.",
      "claude:",
      "  a: 1",
      "claude:",
      "  b: 2",
    ),
    /the claude: block appears more than once/,
  );
});

// FR-3 and FR-4: a rule reaches every provider the same way, and three of them read it
// from `AGENTS.md`, which has no frontmatter at all.
test("a rule cannot carry a provider block", () => {
  const error = rejects(fragment("claude:", "  paths: [src/**]"), /kind: rule fragment cannot carry a claude: block/);
  assert.equal(error.line, 2);
});

test("an unknown top-level key names the provider blocks as its place", () => {
  rejects(
    fragment("kind: skill", "description: Deploys.", "allowed-tools: Read"),
    /unknown frontmatter key "allowed-tools"\. A field only one provider reads goes into that provider's block \(claude:, codex:, antigravity:, opencode:\)/,
  );
});
