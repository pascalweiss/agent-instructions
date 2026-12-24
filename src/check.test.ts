import assert from "node:assert/strict";
import { test } from "node:test";

import { describeDrift } from "./check.ts";
import type {
  ExistingOutput,
  PlannedWrite,
  WritePlan,
} from "./output-writer.ts";

/*
 * The Check Engine reads no files, so every test here builds the plan it renders by
 * hand. That is the point of the split: what a compile would change is decided by
 * `planOutput` and tested against real targets in `src/output-writer.test.ts`, and what
 * is printed about it is decided here. The two meet in `src/cli.test.ts`.
 */

const NO_MANIFEST_CHANGE = {
  path: ".agent-instructions/manifest.json",
  file: "/nowhere/.agent-instructions/manifest.json",
  content: "",
  changed: false,
};

function planOf(
  writes: readonly PlannedWrite[],
  deletes: readonly string[] = [],
  manifestChanged = false,
): WritePlan {
  return {
    writes,
    unchanged: [],
    deletes,
    manifest: { ...NO_MANIFEST_CHANGE, changed: manifestChanged },
  };
}

function write(
  path: string,
  content: string,
  existing: ExistingOutput,
): PlannedWrite {
  return { file: { path, content }, existing };
}

/** A file of `count` numbered lines, so a hunk's context is countable. */
function numbered(count: number, replace: Record<number, string> = {}): string {
  return (
    Array.from({ length: count }, (_, index) => {
      const line = index + 1;
      return replace[line] ?? `line ${line}`;
    }).join("\n") + "\n"
  );
}

test("a plan that changes nothing produces no report at all", () => {
  assert.deepEqual(describeDrift(planOf([])), []);
});

test("a manifest nobody else touched is still drift", () => {
  assert.deepEqual(describeDrift(planOf([], [], true)), [
    "  would write   .agent-instructions/manifest.json",
  ]);
});

test("every changed path is named before any diff is printed", () => {
  const report = describeDrift(
    planOf(
      [
        write("AGENTS.md", "new\n", { kind: "file", content: "old\n" }),
        write("CLAUDE.md", "fresh\n", { kind: "absent" }),
      ],
      [".claude/rules/gone.md"],
      true,
    ),
  );

  assert.deepEqual(report.slice(0, 4), [
    "  would write   AGENTS.md",
    "  would write   CLAUDE.md",
    "  would prune   .claude/rules/gone.md",
    "  would write   .agent-instructions/manifest.json",
  ]);
});

// A pruned file is the one case with no diff: there is no compiled content to compare
// against, and the file is still on disk for whoever wants to read it.
test("a pruned path is named and not diffed", () => {
  assert.deepEqual(describeDrift(planOf([], [".claude/rules/gone.md"])), [
    "  would prune   .claude/rules/gone.md",
  ]);
});

/*
 * `node:util`'s diff reports which side a line came from, and the mapping is the
 * opposite of what its operation names suggest (`src/check.ts`). An asymmetric change
 * is the only kind that catches it: with one line replaced by another, swapping `+`
 * and `-` produces a report that is still well-formed and entirely wrong.
 */
test("a removed line is a minus and an added line is a plus, not the reverse", () => {
  const report = describeDrift(
    planOf([
      write("AGENTS.md", "kept\nadded\n", { kind: "file", content: "kept\n" }),
    ]),
  );

  assert.ok(report.includes(" kept"), "the unchanged line lost its context marker");
  assert.ok(report.includes("+added"), "the compiled side was not marked with +");
  assert.ok(!report.includes("-added"), "the compiled side was marked as removed");
});

/*
 * An empty compiled file that is not on disk yet. Ordinary rather than exotic:
 * `CLAUDE.md` holds the `core: true` fragments and nothing else, so an authoring area
 * with none compiles it to the empty string, and an absent path is never `unchanged`,
 * so it is a planned write on every run until it exists. `node:util`'s `diff` throws on
 * two empty inputs rather than reporting no difference, which used to take the whole
 * command down with a bare "Cannot convert undefined or null to object".
 */
test("an empty file that is not there yet is named, with nothing to diff", () => {
  assert.deepEqual(describeDrift(planOf([write("CLAUDE.md", "", { kind: "absent" })])), [
    "  would write   CLAUDE.md",
  ]);
});

test("an empty file already on disk as an empty file is no drift at all", () => {
  // `planOutput` calls that `unchanged` and never plans a write, so the renderer only
  // has to agree rather than to notice anything.
  assert.deepEqual(
    describeDrift(planOf([write("CLAUDE.md", "", { kind: "file", content: "" })])),
    ["  would write   CLAUDE.md"],
  );
});

test("a file that is not there yet is diffed against /dev/null", () => {
  const report = describeDrift(
    planOf([write(".claude/rules/new.md", "# New\n\nBody.\n", { kind: "absent" })]),
  );

  assert.deepEqual(report.slice(2), [
    "--- /dev/null",
    "+++ .claude/rules/new.md (compiled)",
    "@@ -0,0 +1,3 @@",
    "+# New",
    "+",
    "+Body.",
  ]);
});

// Verified against `diff -u` on the same two files: header, context and counts match
// byte for byte, which is what makes the output paste into any diff viewer.
test("a change deep in a long file prints one hunk with three lines of context", () => {
  const report = describeDrift(
    planOf([
      write("AGENTS.md", numbered(20, { 10: "changed" }), {
        kind: "file",
        content: numbered(20),
      }),
    ]),
  );

  assert.deepEqual(report.slice(2), [
    "--- AGENTS.md (committed)",
    "+++ AGENTS.md (compiled)",
    "@@ -7,7 +7,7 @@",
    " line 7",
    " line 8",
    " line 9",
    "-line 10",
    "+changed",
    " line 11",
    " line 12",
    " line 13",
  ]);
});

test("two changes far apart come out as two hunks, not as the whole file", () => {
  const report = describeDrift(
    planOf([
      write("AGENTS.md", numbered(30, { 2: "top", 29: "bottom" }), {
        kind: "file",
        content: numbered(30),
      }),
    ]),
  );

  const headers = report.filter((line) => line.startsWith("@@"));
  assert.deepEqual(headers, ["@@ -1,5 +1,5 @@", "@@ -26,5 +26,5 @@"]);
  assert.ok(!report.includes(" line 15"), "the untouched middle was printed");
});

// Two changes closer together than twice the context would repeat each other's lines
// if each got its own hunk.
test("two nearby changes are merged into one hunk", () => {
  const report = describeDrift(
    planOf([
      write("AGENTS.md", numbered(20, { 8: "first", 11: "second" }), {
        kind: "file",
        content: numbered(20),
      }),
    ]),
  );

  assert.deepEqual(
    report.filter((line) => line.startsWith("@@")),
    ["@@ -5,10 +5,10 @@"],
  );
});

/*
 * The missing newline is marked on the line handed to `diff`, not patched into its
 * result, so it is a difference like any other and lands in a hunk of its own wherever
 * it falls. An earlier version patched the result and only handled the case where
 * nothing else had changed, which made this one report a first hunk and silently drop
 * the second: a diff that, applied, would not produce the compiled file.
 */
test("a missing final newline is still reported when something else changed too", () => {
  const committed = numbered(20, { 2: "hand-edited" }).trimEnd();
  const report = describeDrift(
    planOf([write("AGENTS.md", numbered(20), { kind: "file", content: committed })]),
  );

  assert.deepEqual(report.slice(2), [
    "--- AGENTS.md (committed)",
    "+++ AGENTS.md (compiled)",
    "@@ -1,5 +1,5 @@",
    " line 1",
    "-hand-edited",
    "+line 2",
    " line 3",
    " line 4",
    " line 5",
    "@@ -17,4 +17,4 @@",
    " line 17",
    " line 18",
    " line 19",
    "-line 20",
    "\\ No newline at end of file",
    "+line 20",
  ]);
});

// Both sides ending without one is a single mark on the context line they share, which
// is the one case where it belongs to both at once.
test("a newline missing from both sides is marked once, on the shared line", () => {
  const report = describeDrift(
    planOf([
      write("AGENTS.md", "one\nTWO\nthree", {
        kind: "file",
        content: "one\ntwo\nthree",
      }),
    ]),
  );

  assert.deepEqual(report.slice(2), [
    "--- AGENTS.md (committed)",
    "+++ AGENTS.md (compiled)",
    "@@ -1,3 +1,3 @@",
    " one",
    "-two",
    "+TWO",
    " three",
    "\\ No newline at end of file",
  ]);
});

// Only the committed side can lack it: every compiler here ends a file with exactly
// one newline, so this only ever describes a file somebody edited by hand.
test("a committed file with no final newline is marked the way diff marks it", () => {
  const report = describeDrift(
    planOf([write("AGENTS.md", "one\ntwo\n", { kind: "file", content: "one\ntwo" })]),
  );

  assert.deepEqual(report.slice(2), [
    "--- AGENTS.md (committed)",
    "+++ AGENTS.md (compiled)",
    "@@ -1,2 +1,2 @@",
    " one",
    "-two",
    "\\ No newline at end of file",
    "+two",
  ]);
});

// The mirror image, which no compiler produces today. Here so that whoever changes one
// so it does finds this already covered rather than a silently wrong marker.
test("an unterminated compiled file is marked on its own side of the diff", () => {
  const report = describeDrift(
    planOf([write("AGENTS.md", "one\ntwo", { kind: "file", content: "one\ntwo\n" })]),
  );

  assert.deepEqual(report.slice(2), [
    "--- AGENTS.md (committed)",
    "+++ AGENTS.md (compiled)",
    "@@ -1,2 +1,2 @@",
    " one",
    "-two",
    "+two",
    "\\ No newline at end of file",
  ]);
});

test("a symlinked path says why it cannot be diffed instead of following it", () => {
  const report = describeDrift(
    planOf([write("CLAUDE.md", "compiled\n", { kind: "symlink" })]),
  );

  // Spelled out in full: the risk is that a line of the file the link points at shows
  // up here, and only an exact match proves none did.
  assert.deepEqual(report, [
    "  would write   CLAUDE.md",
    "",
    "--- CLAUDE.md (committed)",
    "+++ CLAUDE.md (compiled)",
    "CLAUDE.md is a symlink, which this run would replace rather than follow, so " +
      "there is nothing to compare it against.",
  ]);
});

test("each file's diff is separated from the one before it by a blank line", () => {
  const report = describeDrift(
    planOf([
      write("AGENTS.md", "a\n", { kind: "file", content: "b\n" }),
      write("CLAUDE.md", "c\n", { kind: "file", content: "d\n" }),
    ]),
  );

  const headers = report
    .map((line, index) => (line.startsWith("--- ") ? index : -1))
    .filter((index) => index >= 0);
  assert.equal(headers.length, 2);
  for (const index of headers) {
    assert.equal(report[index - 1], "", "a diff began without a blank line above it");
  }
});

/*
 * AINST-58: a file whose executable bit would change is drift (ADR-010), and the report
 * says so in git's own lines, above the header where git prints them. The content claim
 * appears only when the content differs too, since a mode change on its own has no hunk
 * and its bytes are the same.
 */

const SCRIPT = ".claude/skills/deploy/run.sh";

function executableWrite(
  content: string | Uint8Array,
  existing: ExistingOutput,
): PlannedWrite {
  return { file: { path: SCRIPT, content, executable: true }, existing };
}

test("a text file that lost its executable bit is reported with git's mode lines", () => {
  const report = describeDrift(
    planOf([
      executableWrite("#!/bin/sh\n", {
        kind: "file",
        content: "#!/bin/sh\n",
        executable: false,
      }),
    ]),
  );

  assert.deepEqual(report, [
    `  would write   ${SCRIPT}`,
    "",
    "old mode 100644",
    "new mode 100755",
    `--- ${SCRIPT} (committed)`,
    `+++ ${SCRIPT} (compiled)`,
  ]);
});

test("a file made executable by hand is reported the other way round", () => {
  const report = describeDrift(
    planOf([
      write("AGENTS.md", "same\n", { kind: "file", content: "same\n", executable: true }),
    ]),
  );

  assert.deepEqual(report.slice(2, 4), ["old mode 100755", "new mode 100644"]);
});

test("a changed mode and changed content print both, the mode first", () => {
  const report = describeDrift(
    planOf([
      executableWrite("#!/bin/sh\necho new\n", {
        kind: "file",
        content: "#!/bin/sh\necho old\n",
        executable: false,
      }),
    ]),
  );

  assert.deepEqual(report.slice(2), [
    "old mode 100644",
    "new mode 100755",
    `--- ${SCRIPT} (committed)`,
    `+++ ${SCRIPT} (compiled)`,
    "@@ -1,2 +1,2 @@",
    " #!/bin/sh",
    "-echo old",
    "+echo new",
  ]);
});

test("a binary file whose bit alone differs makes no claim about its bytes", () => {
  const bytes = new Uint8Array([0x7f, 0x45, 0xff, 0x00]);
  const committed = Buffer.from(bytes);
  const sameBytes = describeDrift(
    planOf([
      executableWrite(bytes, {
        kind: "file",
        content: committed.toString("utf8"),
        bytes: committed,
        executable: false,
      }),
    ]),
  );
  assert.deepEqual(sameBytes.slice(2), [
    "old mode 100644",
    "new mode 100755",
    `--- ${SCRIPT} (committed)`,
    `+++ ${SCRIPT} (compiled)`,
  ]);

  const otherBytes = Buffer.from([0x7f, 0x45, 0xfe, 0x00]);
  const changed = describeDrift(
    planOf([
      executableWrite(bytes, {
        kind: "file",
        content: otherBytes.toString("utf8"),
        bytes: otherBytes,
        executable: false,
      }),
    ]),
  );
  assert.deepEqual(changed.slice(-1), [
    `${SCRIPT} is a binary file, and its compiled bytes differ from what is committed.`,
  ]);
});

// A created file has no mode to change from, and is named only when it would be
// executable, since that is the one thing about it the plain diff does not show.
test("a new executable file says so, a new plain one does not", () => {
  const executable = describeDrift(
    planOf([executableWrite("#!/bin/sh\n", { kind: "absent" })]),
  );
  assert.deepEqual(executable.slice(2), [
    "new file mode 100755",
    "--- /dev/null",
    `+++ ${SCRIPT} (compiled)`,
    "@@ -0,0 +1 @@",
    "+#!/bin/sh",
  ]);

  const plain = describeDrift(planOf([write("AGENTS.md", "new\n", { kind: "absent" })]));
  assert.equal(plain[2], "--- /dev/null");
});

test("a binary file that is not there yet is diffed against /dev/null, not committed", () => {
  const report = describeDrift(
    planOf([
      {
        file: { path: "logo.png", content: new Uint8Array([0x89, 0x50, 0xff]) },
        existing: { kind: "absent" },
      },
    ]),
  );

  assert.deepEqual(report.slice(2), [
    "--- /dev/null",
    "+++ logo.png (compiled)",
    "logo.png is a binary file, which this run would create.",
  ]);
});
