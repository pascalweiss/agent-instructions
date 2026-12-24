import assert from "node:assert/strict";
import { test } from "node:test";

import { readHandWrittenFrontmatter, scalarText } from "./hand-written-frontmatter.ts";

/** The text of `key` in a file's frontmatter, as `scalarText` reads it. */
function valueOf(content: string, key: string): string | undefined {
  const read = readHandWrittenFrontmatter(content);
  assert.ok(!("problem" in read), JSON.stringify(read));
  const entry = read.entries.find((found) => found.key === key);
  return entry === undefined ? undefined : scalarText(entry);
}

test("a file without frontmatter, or with an unclosed one, has no entries and is all body", () => {
  for (const content of ["# Title\n\nText.\n", "---\nname: open\n\nText.\n"]) {
    assert.deepEqual(readHandWrittenFrontmatter(content), {
      present: false,
      entries: [],
      body: content,
    });
  }
  assert.deepEqual(readHandWrittenFrontmatter("---\n\n---\nText.\n"), {
    present: true,
    entries: [],
    body: "Text.\n",
  });
});

test("a line the scanner cannot place is named by its line in the file", () => {
  const broken = readHandWrittenFrontmatter("---\nname: x\n'quoted': y\n---\n");
  assert.ok("problem" in broken);
  assert.equal(broken.problem.line, 3);
});

test("a scalar reads the same in every YAML form real frontmatter uses", () => {
  const forms: readonly [string, string][] = [
    ["description: Plain text.", "Plain text."],
    ['description: "Double \\"quoted\\" text."', 'Double "quoted" text.'],
    ["description: 'Single ''quoted'' text.'", "Single 'quoted' text."],
    ["description: >-\n  Folded over\n  two lines.", "Folded over two lines."],
    ["description: |\n  Literal\n  block.", "Literal block."],
    ["description: Plain text\n  continued.", "Plain text continued."],
    ["description:\n  Below its key.", "Below its key."],
  ];
  for (const [frontmatter, expected] of forms) {
    assert.equal(valueOf(`---\n${frontmatter}\n---\n`, "description"), expected, frontmatter);
  }
});

test("an empty value, an empty quoted string and an empty block all read as empty", () => {
  for (const frontmatter of ["description:", 'description: ""', "description: >-"]) {
    assert.equal(valueOf(`---\nname: x\n${frontmatter}\n---\n`, "description"), "", frontmatter);
  }
});

// The defect this module fixed on the way out of `src/capability-migration.ts`: a comment
// line belongs to the entry after it, and the one after the last key to that key, and
// both were read as part of the value.
test("a comment line above a key, or after the last one, is no part of its value", () => {
  const content = [
    "---",
    "# What this skill is called.",
    "name: probe",
    "# When to use it.",
    "description: Probes things.",
    "# Trailing remark.",
    "---",
    "",
  ].join("\n");

  assert.equal(valueOf(content, "name"), "probe");
  assert.equal(valueOf(content, "description"), "Probes things.");
});
