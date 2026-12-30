import { scanBlock, type BlockEntry, type BlockProblem } from "./provider-blocks.ts";

/**
 * The frontmatter of a file written for a provider rather than in the fragment format: a
 * hand-written `SKILL.md`, command or agent file that onboarding migrates (ADR-008), and a
 * package skill's `SKILL.md` that a machine-level compile copies (ADR-013).
 *
 * `src/frontmatter.ts` parses the fragment format, which is this tool's own and strict
 * about every key. A file written for a provider is not: it carries whatever keys its
 * provider defines, in whatever YAML form its author chose. So this module reads its
 * top-level keys the way ADR-009 reads a provider block, a `key:` line at the base
 * indentation with the further-indented lines after it belonging to it (`scanBlock`), and
 * turns no more than the scalars a caller asks for into text. Both callers need exactly
 * that, and neither has a YAML parser to need more (no runtime dependencies).
 */

/** A file's frontmatter, read as top-level entries, and the body below it. */
export interface HandWrittenFrontmatter {
  /** Whether the file opens with a closed frontmatter block at all. */
  present: boolean;
  /** The top-level entries, in the order they were written; empty without frontmatter. */
  entries: readonly BlockEntry[];
  /** Everything below the closing delimiter, or the whole file when there is none. */
  body: string;
}

const DELIMITER = "---";

/** Where the frontmatter lies, or undefined when the file opens with none. */
function split(content: string): { lines: string[]; body: string } | undefined {
  const lines = content.split("\n");
  if (lines[0]?.trim() !== DELIMITER) return undefined;
  const closing = lines.findIndex((line, index) => index > 0 && line.trim() === DELIMITER);
  if (closing === -1) return undefined;
  return { lines: lines.slice(1, closing), body: lines.slice(closing + 1).join("\n") };
}

/**
 * Reads a hand-written file's frontmatter, or names the line it cannot place.
 *
 * A file with no frontmatter, or with one that is never closed, reads as no entries and
 * the whole file as its body: whether that is acceptable is the caller's question, since
 * onboarding can take a description from the text and a package skill cannot. Line
 * numbers are the file's own, so a problem points at the line its author opens.
 */
export function readHandWrittenFrontmatter(
  content: string,
): HandWrittenFrontmatter | { problem: BlockProblem } {
  const found = split(content);
  if (found === undefined) return { present: false, entries: [], body: content };
  if (found.lines.every((line) => line.trim() === "")) {
    return { present: true, entries: [], body: found.body };
  }
  const scanned = scanBlock(
    { line: 1, lines: found.lines.map((text, index) => ({ text, line: index + 2 })) },
    "yaml",
  );
  if ("problem" in scanned) return scanned;
  return { present: true, entries: scanned.entries, body: found.body };
}

/**
 * An entry's value written in any of the YAML forms real frontmatter uses, as one line.
 *
 * A folded or literal block is joined with single spaces, which is how YAML folds `>`
 * anyway. Double quotes are unescaped for the two escapes that occur in prose, and single
 * quotes for their doubled quote. A plain value continued on indented lines is folded the
 * same way. An empty value, an empty quoted string and a block indicator with nothing
 * below it all read as the empty string, which is what YAML makes of each.
 *
 * The key line is found rather than assumed to be the first: a comment line written just
 * above a key belongs to that key's entry (`scanBlock`), and so does one at the base
 * indentation after the last key. Neither is part of the value, and only the indented
 * lines after the key line continue it.
 */
export function scalarText(entry: BlockEntry): string {
  const lines = entry.text.split("\n");
  const keyIndex = lines.findIndex((line) => !line.trimStart().startsWith("#"));
  const first = lines[keyIndex] ?? "";
  const value = first.slice(first.indexOf(":") + 1).trim();
  const continued = lines
    .slice(keyIndex + 1)
    .filter((line) => /^\s/.test(line))
    .map((line) => line.trim())
    .filter((line) => line !== "");

  if (/^[>|][-+]?$/.test(value)) return continued.join(" ");
  if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
    return value.slice(1, -1).replace(/\\(["\\])/g, "$1");
  }
  if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) {
    return value.slice(1, -1).replace(/''/g, "'");
  }
  return [value, ...continued].join(" ").trim();
}
