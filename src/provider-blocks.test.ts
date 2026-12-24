import assert from "node:assert/strict";
import { test } from "node:test";

import {
  mergedEntries,
  scanBlock,
  type BlockDialect,
  type BlockEntry,
  type Provider,
  type ProviderBlock,
} from "./provider-blocks.ts";

/** A block as the frontmatter parser hands it over: already dedented, lines numbered from 10. */
function scan(dialect: BlockDialect, ...lines: string[]) {
  return scanBlock(
    { line: 9, lines: lines.map((text, index) => ({ text, line: 10 + index })) },
    dialect,
  );
}

function entries(dialect: BlockDialect, ...lines: string[]): BlockEntry[] {
  const result = scan(dialect, ...lines);
  assert.ok("entries" in result, `expected entries, got ${JSON.stringify(result)}`);
  return result.entries;
}

function problem(dialect: BlockDialect, ...lines: string[]) {
  const result = scan(dialect, ...lines);
  assert.ok("problem" in result, `expected a problem, got ${JSON.stringify(result)}`);
  return result.problem;
}

/*
 * YAML, which is every artifact's frontmatter but Codex's subagent file. The scanner
 * reads keys and nothing more: what follows a key belongs to it, verbatim.
 */

test("a YAML block splits into one entry per top-level key, values untouched", () => {
  const found = entries(
    "yaml",
    "disable-model-invocation: true",
    "allowed-tools: Bash(git tag:*), Read",
    "metadata:",
    "  owner: release",
    "  audience:  agents   # spacing and comment kept",
  );

  assert.deepEqual(
    found.map((entry) => [entry.key, entry.line]),
    [
      ["disable-model-invocation", 10],
      ["allowed-tools", 11],
      ["metadata", 12],
    ],
  );
  assert.equal(
    found[2]?.text,
    "metadata:\n  owner: release\n  audience:  agents   # spacing and comment kept",
  );
});

// YAML allows a sequence at the same indentation as the key holding it, which is how
// hand-written frontmatter often looks, so those lines belong to the key above them.
test("a list written at the key's own indentation belongs to that key", () => {
  const found = entries("yaml", "tools:", "- Read", "- Grep", "model: sonnet");

  assert.equal(found[0]?.text, "tools:\n- Read\n- Grep");
  assert.equal(found[1]?.key, "model");
});

test("a comment line travels with the entry it precedes", () => {
  const found = entries("yaml", "a: 1", "# about b", "b: 2", "# trailing");

  assert.equal(found[1]?.text, "# about b\nb: 2\n# trailing");
});

test("blank lines inside an entry are kept and trailing ones are not", () => {
  const found = entries("yaml", "a: |", "  one", "", "  two", "", "b: 2");

  assert.equal(found[0]?.text, "a: |\n  one\n\n  two");
});

test("the same key twice in one block is refused, naming the second line", () => {
  const found = problem("yaml", "model: a", "model: b");

  assert.equal(found.line, 11);
  assert.match(found.message, /model appears twice/);
});

test("a quoted or flow-style key is refused rather than guessed at", () => {
  assert.match(problem("yaml", '"quoted": 1').message, /plain/);
  assert.match(problem("yaml", "{a: 1}").message, /plain/);
});

test("a list item before any key is refused", () => {
  assert.match(problem("yaml", "- Read").message, /before any key/);
});

test("a line that is not a key is refused with the line it is on", () => {
  const found = problem("yaml", "a: 1", "just prose");

  assert.equal(found.line, 11);
  assert.match(found.message, /expected a "key: value" line/);
});

test("a block of comments alone holds no key and is refused", () => {
  assert.match(problem("yaml", "# nothing").message, /holds no key/);
});

/*
 * TOML, which is Codex's subagent file (`docs/PROVIDERS.md`). Keys before the first table
 * header are the file's top level; from a header on, everything belongs to the table.
 */

test("a TOML block reads its top-level keys and keeps a table as one entry", () => {
  const found = entries(
    "toml",
    'model_reasoning_effort = "high"',
    'sandbox_mode = "read-only"',
    "",
    "[mcp_servers.probe]",
    'command = "true"',
    "# still the table",
    'args = ["x"]',
  );

  assert.deepEqual(
    found.map((entry) => [entry.key, entry.root]),
    [
      ["model_reasoning_effort", "model_reasoning_effort"],
      ["sandbox_mode", "sandbox_mode"],
      ["[mcp_servers.probe]", "mcp_servers"],
    ],
  );
  assert.equal(
    found[2]?.text,
    '[mcp_servers.probe]\ncommand = "true"\n# still the table\nargs = ["x"]',
  );
});

test("a dotted key is its own entry, rooted at its first segment", () => {
  const found = entries("toml", "a.b = 1", "a . c = 2");

  assert.deepEqual(
    found.map((entry) => [entry.key, entry.root]),
    [
      ["a.b", "a"],
      ["a.c", "a"],
    ],
  );
});

// The case the multi-line tracking exists for: prose inside a string is exactly where a
// line reading like a key turns up.
test("a line inside a multi-line string is never read as a key", () => {
  const found = entries(
    "toml",
    "notes = '''",
    "name = not a key",
    "'''",
    "other = 1",
  );

  assert.deepEqual(
    found.map((entry) => entry.key),
    ["notes", "other"],
  );
});

test("the closing line of a multi-line array stays with its key", () => {
  const found = entries("toml", "args = [", '  "a",', "]", "other = 1");

  assert.equal(found[0]?.text, 'args = [\n  "a",\n]');
});

test("an array of tables may repeat its header, and a table may not", () => {
  assert.equal(entries("toml", "[[x]]", "a = 1", "[[x]]", "a = 2").length, 2);
  assert.match(problem("toml", "[x]", "a = 1", "[x]").message, /\[x\] appears twice/);
});

test("a quoted TOML key is refused", () => {
  assert.match(problem("toml", '"a b" = 1').message, /plain/);
});

/*
 * Merging: how several providers' blocks become one file's lines.
 */

function block(provider: Provider, ...pairs: [string, string][]): ProviderBlock {
  return {
    provider,
    line: 1,
    dialect: "yaml",
    entries: pairs.map(([key, text]) => ({ key, root: key, text, line: 1 })),
  };
}

test("only the readers' blocks are merged, in provider order", () => {
  const blocks = [
    block("opencode", ["license", "license: MIT"]),
    block("claude", ["allowed-tools", "allowed-tools: Read"]),
    block("codex", ["x", "x: 1"]),
  ];

  assert.deepEqual(mergedEntries(blocks, ["opencode", "claude"]), [
    "allowed-tools: Read",
    "license: MIT",
  ]);
  assert.deepEqual(mergedEntries(blocks, ["antigravity"]), []);
});

test("an entry two readers write identically is written once", () => {
  const blocks = [
    block("codex", ["metadata", "metadata:\n  owner: a"]),
    block("opencode", ["metadata", "metadata:\n  owner: a"]),
  ];

  assert.deepEqual(mergedEntries(blocks, ["codex", "opencode"]), [
    "metadata:\n  owner: a",
  ]);
});

// The loader refuses this pair; reaching the merge with it is a caller that skipped the
// loader, which is loud rather than resolved by picking one.
test("two readers writing one key differently is a wiring error", () => {
  const blocks = [
    block("codex", ["metadata", "metadata: a"]),
    block("opencode", ["metadata", "metadata: b"]),
  ];

  assert.throws(() => mergedEntries(blocks, ["codex", "opencode"]), /differently/);
});
