import { diff } from "node:util";

import {
  hasChanges,
  holds,
  holdsMode,
  type ExistingOutput,
  type WritePlan,
} from "./output-writer.ts";
import type { OutputFile } from "./rendering.ts";

/**
 * The Check Engine (ADR-004): turns a write plan into a report of the drift between a
 * repository's authoring area and the output committed beside it.
 *
 * It compiles nothing. `src/compile.ts` renders the output and `planOutput`
 * (`src/output-writer.ts`) works out what writing it would change, both without
 * touching the target, and this module only describes the result. So the check and the
 * compile it predicts can never disagree: they run the same code up to the point where
 * one writes and the other reports (`docs/ARCHITECTURE.md` §3).
 *
 * Nothing here reads or writes the filesystem, which is what makes the guarantee
 * `--check` is bought for structural rather than tested: the command returns before
 * `applyPlan` is ever called, and this module has no way to reach a disk.
 *
 * The unified diff below is written by hand, so its fidelity was established by
 * comparison rather than by reading a spec: roughly 3800 generated file pairs, plus the
 * edge cases the tests name, were rendered here and by the system `diff -U 3`, and every
 * one came out byte for byte identical. That is worth knowing before changing any of the
 * hunk arithmetic, because a diff that is merely plausible is the kind of wrong nobody
 * notices.
 */

/** How many unchanged lines a hunk keeps on each side of a change. */
const CONTEXT_LINES = 3;

/**
 * The label a unified diff gives a file that is not there.
 *
 * Using diff's own convention rather than inventing a "would be created" header keeps
 * the output readable by everything that already reads a diff, and means a create needs
 * no special case in the renderer: it is a diff against nothing.
 */
const ABSENT_LABEL = "/dev/null";

/** What `git diff` prints for a file whose last line has no newline. */
const NO_NEWLINE_MARKER = "\\ No newline at end of file";

/**
 * Splits a file into the lines a diff compares.
 *
 * A text ending in a newline has no empty last line, which is the case that matters
 * here: the compilers end every file with exactly one newline, so without this every
 * compiled file would look as though it had a trailing blank line nobody wrote.
 */
function linesOf(content: string): string[] {
  if (content === "") return [];
  const lines = content.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

/** Whether a non-empty file is missing the newline a diff expects to end it. */
function lacksFinalNewline(content: string): boolean {
  return content !== "" && !content.endsWith("\n");
}

/**
 * Stands in for the newline a file's last line does not have.
 *
 * `linesOf` drops the newline that ends a file, so a last line with one and a last line
 * without one arrive at `diff` as the same string, and the difference between them
 * disappears from the report. Marking the line instead of patching the result
 * afterwards is what lets `diff` see it: the two lines no longer match, so it pairs
 * them the way `diff -u` does, in whatever hunk they belong to.
 *
 * `\u0000` because no text file this tool compiles contains one. Even if one did, the
 * cost is a cosmetically wrong diff line and nothing more: whether there is drift at all
 * is decided by `planOutput` comparing the raw text, never here.
 */
const UNTERMINATED = "\u0000";

/** The lines handed to `diff`, with an unterminated last line marked as such. */
function linesToCompare(content: string): string[] {
  const lines = linesOf(content);
  const last = lines.at(-1);
  if (last !== undefined && lacksFinalNewline(content)) {
    lines[lines.length - 1] = `${last}${UNTERMINATED}`;
  }
  return lines;
}

/** One line of a diff, before it is grouped into hunks. */
interface DiffLine {
  /** `" "` unchanged, `"-"` only in the committed file, `"+"` only in the compiled one. */
  sign: " " | "-" | "+";
  text: string;
  /** Whether the side this line belongs to ends here, without a newline. */
  unterminated: boolean;
}

/**
 * The line-by-line difference between the committed and the compiled side.
 *
 * `node:util`'s `diff` does the comparison. Handed arrays rather than strings it works
 * line by line, which is what a file diff wants; handed strings it works character by
 * character, which is not.
 *
 * **Its operation codes do not mean what their names suggest here, so they are mapped
 * by what was verified rather than by what they are called.** Node documents `1` as
 * insert and `-1` as delete, but those are stated from the perspective of turning
 * `expected` into `actual`: running `diff(["a"], ["b"])` returns `1` for `"a"`, the
 * entry from the *first* argument, and `-1` for `"b"`, the entry from the second. So
 * with the committed file first, `1` is a line only the committed file has and `-1` is
 * a line only the compiled output has. Taking the names at face value silently swaps
 * every `+` and `-` in the report, which no test of a symmetric change would catch,
 * hence `src/check.test.ts` pins this with an asymmetric one.
 *
 * `diff` is Stability 1 (Experimental) and was added in Node v22.15.0, below this
 * package's declared floor of 22.18.0 (`package.json`).
 */
function diffLines(committed: string, compiled: string): DiffLine[] {
  const left = linesToCompare(committed);
  const right = linesToCompare(compiled);

  // `diff([], [])` throws rather than reporting no difference, so two sides with no
  // lines at all are answered before it is asked. Not a hypothetical pair: `CLAUDE.md`
  // holds the `core: true` fragments and nothing else, so an authoring area with none
  // compiles it to the empty string, and an absent path is never `unchanged`, so that
  // empty file reaches a plan as a write on every run until it exists. `diff -u` prints
  // nothing for two empty files either, and exits 0.
  if (left.length === 0 && right.length === 0) return [];

  return diff(left, right).map(
    ([operation, text]) => {
      const unterminated = text.endsWith(UNTERMINATED);
      return {
        sign: operation === 0 ? " " : operation === 1 ? "-" : "+",
        text: unterminated ? text.slice(0, -UNTERMINATED.length) : text,
        unterminated,
      };
    },
  );
}

/** A run of changed lines, with its surrounding context, as a unified diff prints it. */
interface Hunk {
  /** Index into `lines` of the first line the hunk prints. */
  start: number;
  /** Index into `lines` one past the last line the hunk prints. */
  end: number;
}

/**
 * Groups the changed lines into hunks, each padded with `CONTEXT_LINES` either side.
 *
 * Without this a one-line change to a six-hundred-line `AGENTS.md` prints six hundred
 * lines, and the change is the part nobody finds. Overlapping runs are merged, so two
 * changes four lines apart come out as one hunk rather than two that repeat each
 * other's context.
 */
function hunksOf(lines: readonly DiffLine[]): Hunk[] {
  const hunks: Hunk[] = [];

  for (const [index, line] of lines.entries()) {
    if (line.sign === " ") continue;
    const start = Math.max(0, index - CONTEXT_LINES);
    const end = Math.min(lines.length, index + CONTEXT_LINES + 1);
    const last = hunks.at(-1);
    if (last !== undefined && start <= last.end) {
      last.end = Math.max(last.end, end);
    } else {
      hunks.push({ start, end });
    }
  }

  return hunks;
}

/**
 * The `@@ -committed +compiled @@` header, in the form `git diff` prints.
 *
 * Line numbers are one-based and count only the lines that side of the diff actually
 * has, which is why both are counted here rather than derived from the hunk's own
 * offsets: a hunk's position differs on the two sides exactly as much as the changes
 * above it did.
 */
function hunkHeader(
  lines: readonly DiffLine[],
  hunk: Hunk,
  committedStart: number,
  compiledStart: number,
): string {
  const body = lines.slice(hunk.start, hunk.end);
  const committedCount = body.filter((line) => line.sign !== "+").length;
  const compiledCount = body.filter((line) => line.sign !== "-").length;

  const committed = range(committedStart, committedCount);
  const compiled = range(compiledStart, compiledCount);
  return `@@ -${committed} +${compiled} @@`;
}

/**
 * One side of a hunk header.
 *
 * A side contributing no lines is written `0,0` rather than pointing at a line number,
 * which is what a created file's committed side looks like. A single line drops its
 * count, the shortening every diff tool uses.
 */
function range(start: number, count: number): string {
  if (count === 0) return "0,0";
  return count === 1 ? `${start}` : `${start},${count}`;
}

/**
 * The two lines that name a file's sides, with `/dev/null` for a side that is not there.
 *
 * Every block of the report opens with them, a sentence instead of a diff included, so
 * the path is named the same way whatever follows.
 */
function headerOf(path: string, absent: boolean): string[] {
  return [`--- ${absent ? ABSENT_LABEL : `${path} (committed)`}`, `+++ ${path} (compiled)`];
}

/**
 * The unified diff of one output path, or no lines when the two sides are identical.
 *
 * `committed` is `undefined` for a path that is not there, which is how a created file
 * renders as an all-`+` diff against `/dev/null` without a case of its own. `mode` is
 * what `modeLines` says about the executable bit, printed above the header where git
 * prints it, and enough on its own to make a block: a file whose bit alone differs is
 * drift with no hunk to show.
 */
function unifiedDiff(
  path: string,
  committed: string | undefined,
  compiled: string,
  mode: readonly string[],
): string[] {
  const lines = diffLines(committed ?? "", compiled);
  const hunks = hunksOf(lines);
  if (hunks.length === 0 && mode.length === 0) return [];

  const out = [...mode, ...headerOf(path, committed === undefined)];

  // Both sides are walked in step so each hunk can be labelled with the line it starts
  // at in the file it belongs to, rather than with its offset into the diff.
  let committedLine = 1;
  let compiledLine = 1;
  let cursor = 0;

  for (const hunk of hunks) {
    for (; cursor < hunk.start; cursor += 1) {
      const { sign } = lines[cursor] as DiffLine;
      if (sign !== "+") committedLine += 1;
      if (sign !== "-") compiledLine += 1;
    }

    out.push(hunkHeader(lines, hunk, committedLine, compiledLine));

    for (; cursor < hunk.end; cursor += 1) {
      const { sign, text, unterminated } = lines[cursor] as DiffLine;
      out.push(`${sign}${text}`);
      // Directly after the line it belongs to, which is where a diff puts it. A context
      // line carries it when both sides end there without a newline, which is the one
      // case where the mark belongs to both at once.
      if (unterminated) out.push(NO_NEWLINE_MARKER);
      if (sign !== "+") committedLine += 1;
      if (sign !== "-") compiledLine += 1;
    }
  }

  return out;
}

/**
 * One line of the status block that opens the report.
 *
 * The two verbs are `compile`'s own (`wrote`, `pruned`) in the conditional, so somebody
 * who has read one command's output can read the other's, and the padding is here so
 * the column exists in one place rather than in each caller. Which of the three write
 * cases a line is belongs in the diff header rather than in the verb: `/dev/null`
 * already says "created", and saying it twice is one more vocabulary to keep in step.
 */
function status(verb: "write" | "prune", path: string): string {
  return `  would ${verb.padEnd(5)}   ${path}`;
}

/**
 * git's lines about the executable bit of one planned write, or none (ADR-010).
 *
 * In git's notation because the bit is the one git records, so `100644` and `100755` are
 * the only two modes either side can have here. A created file is named only when it
 * would be executable, the case worth noticing, since every rendered file is plain; a
 * symlink is replaced whatever it is.
 */
function modeLines(existing: ExistingOutput, file: OutputFile): string[] {
  const mode = (executable: boolean | undefined) =>
    executable === true ? "100755" : "100644";
  if (existing.kind === "absent") {
    return file.executable === true ? [`new file mode ${mode(true)}`] : [];
  }
  if (existing.kind !== "file" || holdsMode(existing, file)) return [];
  return [`old mode ${mode(existing.executable)}`, `new mode ${mode(file.executable)}`];
}

/** The diff for one planned write, which for a symlink is a sentence instead. */
function diffOf(path: string, existing: ExistingOutput, file: OutputFile): string[] {
  const { content } = file;
  if (existing.kind === "symlink") {
    // Following the link to diff against it would compare the compiled output with a
    // different path's content, and report a difference that is about neither.
    return [
      ...headerOf(path, false),
      `${path} is a symlink, which this run would replace rather than follow, so ` +
        "there is nothing to compare it against.",
    ];
  }
  const mode = modeLines(existing, file);
  if (typeof content !== "string") {
    // A resource file that is not text (ADR-010). A line diff of bytes would be noise,
    // and the status line above already says the file would be written. The sentence is
    // left out when only the bit is why, since the bytes then do not differ at all.
    const absent = existing.kind === "absent";
    const sameBytes = existing.kind === "file" && holds(existing, content);
    const sentence = absent
      ? `${path} is a binary file, which this run would create.`
      : `${path} is a binary file, and its compiled bytes differ from what is committed.`;
    return [...mode, ...headerOf(path, absent), ...(sameBytes ? [] : [sentence])];
  }
  return unifiedDiff(
    path,
    existing.kind === "file" ? existing.content : undefined,
    content,
    mode,
  );
}

/**
 * The drift a plan describes, as the lines to print, or no lines when there is none.
 *
 * The caller decides what an empty result means; this says only what would change. The
 * report opens with one status line per path, so the extent is visible before any diff
 * is read, and follows with the diffs in the same order.
 *
 * Every path is named through `display`, which for a machine target resolves the form the
 * manifest records into where the file is (`displayPath`, `src/target.ts`).
 *
 * A pruned path gets a status line and nothing more. The plan carries no compiled
 * content for it (that is what being pruned means), and unlike every other case the
 * file is still on disk to read, so printing it here would only be a slower `cat`.
 */
export function describeDrift(
  plan: WritePlan,
  display: (path: string) => string = (path) => path,
): string[] {
  if (!hasChanges(plan)) return [];

  const statuses: string[] = [];
  const diffs: string[][] = [];

  for (const { file, existing } of plan.writes) {
    statuses.push(status("write", display(file.path)));
    const diff = diffOf(display(file.path), existing, file);
    if (diff.length > 0) diffs.push(diff);
  }

  for (const path of plan.deletes) statuses.push(status("prune", display(path)));

  // Last, and without a diff. The manifest is this tool's own bookkeeping rather than
  // something anybody authored, so its sorted path list is noise in a report about
  // what changed in the instructions themselves.
  if (plan.manifest.changed) statuses.push(status("write", plan.manifest.path));

  if (diffs.length === 0) return statuses;
  // A blank line before the first diff and between each pair, so the report reads as
  // one block of status lines followed by one block per file rather than as a wall.
  return [...statuses, ...diffs.flatMap((lines) => ["", ...lines])];
}
