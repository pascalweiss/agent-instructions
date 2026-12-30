/**
 * Provider blocks (ADR-009): frontmatter a fragment carries for one provider only, written
 * verbatim into every artifact that provider reads for the fragment.
 *
 * This module knows the block's grammar and nothing about where a block lands. It turns
 * a block's lines into top-level entries, so that a caller can refuse a key the tool
 * writes itself, find the same key written twice, and merge the blocks of several
 * providers into one file. Which providers read which file, and so which blocks meet,
 * belongs to the mappings (`src/capability-compiler.ts`).
 *
 * **Reading the keys is all it does.** A value is never parsed, quoted, re-indented or
 * checked, and that is the decision rather than a shortcut: this package has no YAML
 * parser and no TOML parser (no runtime dependencies), and copying lines is what lets a
 * block carry anything the provider accepts, nested maps and tables included. What the
 * scanner does recognise it recognises strictly, the same stance `src/frontmatter.ts`
 * takes: a line it cannot place is an error naming the line, never a guess.
 */

/** The four providers, in the order their blocks are written into a shared file. */
export const PROVIDERS = ["claude", "codex", "antigravity", "opencode"] as const;

export type Provider = (typeof PROVIDERS)[number];

export function isProvider(value: string): value is Provider {
  return (PROVIDERS as readonly string[]).includes(value);
}

/** How a provider is named in a message, since the block key is not its product name. */
export const PROVIDER_NAMES: Readonly<Record<Provider, string>> = {
  claude: "Claude Code",
  codex: "Codex",
  antigravity: "Antigravity",
  opencode: "OpenCode",
};

/**
 * The language of the file a block lands in, which is the language it is written in.
 *
 * YAML frontmatter for every artifact but one: Codex's subagent definition is a TOML file
 * (`docs/PROVIDERS.md`, "Codex: machine-level paths"), and a block for it is TOML too,
 * because the tool never translates a block.
 */
export type BlockDialect = "yaml" | "toml";

/** One line of a block as authored, with the line of the fragment file it came from. */
export interface BlockLine {
  /** The line with the block's base indentation removed; an empty string when blank. */
  text: string;
  line: number;
}

/** A block as the frontmatter parser found it, before its entries are known. */
export interface RawProviderBlock {
  provider: Provider;
  /** The line holding the provider key, which is what a problem about the whole block names. */
  line: number;
  lines: readonly BlockLine[];
}

/** One top-level entry of a block: a key, and every line that belongs to it. */
export interface BlockEntry {
  /**
   * The entry's key as the file will state it, which is what identifies the entry when
   * two blocks meet in one file.
   *
   * For YAML that is the mapping key. For TOML it is the dotted key path, or the table
   * header, brackets included: `a.b` and `a.c` are two entries of one table in TOML, and
   * a header is a different thing from a key of the same name.
   */
  key: string;
  /**
   * The name that decides whether the entry touches a field the tool writes itself:
   * the first segment of a dotted TOML key or header, and the key itself in YAML.
   */
  root: string;
  /** The entry's lines, joined with newlines, with no trailing blank line. */
  text: string;
  line: number;
}

export interface ProviderBlock {
  provider: Provider;
  line: number;
  dialect: BlockDialect;
  entries: readonly BlockEntry[];
}

/** A block the scanner could not read, with the line to point at. */
export interface BlockProblem {
  line: number;
  message: string;
}

interface OpenEntry {
  key: string;
  root: string;
  lines: string[];
  line: number;
}

const QUOTED_OR_FLOW = /^["'{[?&*!|>%@`]/;

/** A plain YAML mapping key: anything up to a colon that is followed by a space or the end. */
const YAML_KEY = /^([^:#\s][^:]*?):(?:\s|$)/;

/** A bare TOML key, possibly dotted, followed by `=` or by the dot of a dotted key. */
const TOML_KEY = /^([A-Za-z0-9_-]+(?:\s*\.\s*[A-Za-z0-9_-]+)*)\s*=/;

const TOML_HEADER = /^(\[\[?)\s*([^\]]*?)\s*(\]\]?)\s*(?:#.*)?$/;

function indentation(text: string): number {
  return text.length - text.trimStart().length;
}

function finish(entry: OpenEntry): BlockEntry {
  const lines = [...entry.lines];
  while (lines.length > 0 && lines[lines.length - 1]?.trim() === "") lines.pop();
  return { key: entry.key, root: entry.root, text: lines.join("\n"), line: entry.line };
}

/**
 * Counts the TOML multi-line string delimiters a line opens or closes, so that the lines
 * inside such a string are never read as keys. A body written as `'''` holds prose, and
 * prose is exactly where a line like `name = x` turns up.
 */
function toggleMultiline(text: string, open: string | undefined): string | undefined {
  let state = open;
  let index = 0;
  while (index < text.length) {
    if (state === undefined) {
      const literal = text.indexOf("'''", index);
      const basic = text.indexOf('"""', index);
      const next = [literal, basic].filter((at) => at !== -1).sort((a, b) => a - b)[0];
      if (next === undefined) return state;
      state = text.startsWith("'''", next) ? "'''" : '"""';
      index = next + 3;
    } else {
      const close = text.indexOf(state, index);
      if (close === -1) return state;
      state = undefined;
      index = close + 3;
    }
  }
  return state;
}

/**
 * Splits a block into its top-level entries, or reports the first line it cannot place.
 *
 * Comment lines at the block's base indentation belong to the entry after them, or to the
 * last one when nothing follows, so that merging two blocks moves a comment with the entry
 * it describes. A key appearing twice in one block is refused: the file could only keep
 * one of them, and which one would depend on the provider's parser.
 *
 * A hand-written file's whole frontmatter is read the same way, as one block whose base
 * indentation is none (`src/hand-written-frontmatter.ts`), which is why this takes the
 * lines and not a provider.
 */
export function scanBlock(
  raw: Pick<RawProviderBlock, "line" | "lines">,
  dialect: BlockDialect,
): { entries: BlockEntry[] } | { problem: BlockProblem } {
  const entries: OpenEntry[] = [];
  const seen = new Set<string>();
  let pendingComments: string[] = [];
  let current: OpenEntry | undefined;
  let inTable = false;
  let multiline: string | undefined;

  const open = (key: string, root: string, text: string, line: number) => {
    current = { key, root, lines: [...pendingComments, text], line };
    pendingComments = [];
    entries.push(current);
  };

  // A line that continues the open entry takes any comment waiting before it along, so a
  // comment stays where it was written rather than moving to the next key.
  const append = (entry: OpenEntry, text: string) => {
    entry.lines.push(...pendingComments, text);
    pendingComments = [];
  };

  for (const { text, line } of raw.lines) {
    if (multiline !== undefined) {
      if (current !== undefined) append(current, text);
      multiline = toggleMultiline(text, multiline);
      continue;
    }

    if (text.trim() === "") {
      if (current !== undefined && pendingComments.length === 0) current.lines.push(text);
      continue;
    }

    if (indentation(text) > 0) {
      if (current === undefined) {
        return {
          problem: {
            line,
            message: "a block line is indented further than a key that could hold it",
          },
        };
      }
      append(current, text);
      if (dialect === "toml") multiline = toggleMultiline(text, multiline);
      continue;
    }

    if (text.startsWith("#")) {
      pendingComments.push(text);
      continue;
    }

    if (dialect === "yaml") {
      if (text === "-" || text.startsWith("- ")) {
        if (current === undefined) {
          return { problem: { line, message: "a list item appears before any key in the block" } };
        }
        append(current, text);
        continue;
      }
      if (QUOTED_OR_FLOW.test(text)) {
        return {
          problem: {
            line,
            message: "write the keys of a block plain, not quoted or in flow style",
          },
        };
      }
      const match = YAML_KEY.exec(text);
      if (match?.[1] === undefined) {
        return {
          problem: {
            line,
            message: `expected a "key: value" line in the block, found ${JSON.stringify(text)}`,
          },
        };
      }
      const key = match[1].trim();
      if (seen.has(key)) {
        return { problem: { line, message: `${key} appears twice in the block` } };
      }
      seen.add(key);
      open(key, key, text, line);
      continue;
    }

    // TOML.
    const header = TOML_HEADER.exec(text);
    if (header !== null) {
      const name = (header[2] ?? "").replace(/\s+/g, "");
      if (name === "" || /["']/.test(name)) {
        return {
          problem: {
            line,
            message: "write a table header in a block with a plain, unquoted name",
          },
        };
      }
      const arrayOfTables = header[1] === "[[";
      const key = arrayOfTables ? `[[${name}]]` : `[${name}]`;
      if (!arrayOfTables && seen.has(key)) {
        return { problem: { line, message: `${key} appears twice in the block` } };
      }
      seen.add(key);
      inTable = true;
      open(key, name.split(".")[0] ?? name, text, line);
      continue;
    }

    const keyMatch = TOML_KEY.exec(text);
    if (keyMatch?.[1] !== undefined && !inTable) {
      const key = keyMatch[1].replace(/\s+/g, "");
      if (seen.has(key)) {
        return { problem: { line, message: `${key} appears twice in the block` } };
      }
      seen.add(key);
      open(key, key.split(".")[0] ?? key, text, line);
      multiline = toggleMultiline(text, multiline);
      continue;
    }

    if (/^["']/.test(text)) {
      return {
        problem: { line, message: "write the keys of a block plain, not quoted" },
      };
    }

    // A key under a table header, or the closing line of a multi-line array: either way
    // it belongs to the entry already open.
    if (current === undefined) {
      return {
        problem: {
          line,
          message: `expected a "key = value" line in the block, found ${JSON.stringify(text)}`,
        },
      };
    }
    append(current, text);
    multiline = toggleMultiline(text, multiline);
  }

  if (entries.length === 0) {
    return { problem: { line: raw.line, message: "the block holds no key" } };
  }
  const last = entries[entries.length - 1];
  if (last !== undefined) last.lines.push(...pendingComments);

  return { entries: entries.map(finish) };
}

/**
 * The entries of the given readers' blocks, in provider order, each written once.
 *
 * The loader has already refused two readers of one file writing a key differently
 * (`src/capability-compiler.ts`), so a disagreement here is a caller that skipped it, and
 * is thrown as the wiring mistake it is rather than resolved by picking one.
 */
export function mergedEntries(
  blocks: readonly ProviderBlock[],
  readers: readonly Provider[],
): string[] {
  const written = new Map<string, string>();
  const texts: string[] = [];

  for (const provider of PROVIDERS) {
    if (!readers.includes(provider)) continue;
    const block = blocks.find((candidate) => candidate.provider === provider);
    if (block === undefined) continue;

    for (const entry of block.entries) {
      const earlier = written.get(entry.key);
      if (earlier === undefined) {
        written.set(entry.key, entry.text);
        texts.push(entry.text);
      } else if (earlier !== entry.text) {
        throw new Error(
          `two blocks write ${entry.key} differently into one file, which the loader ` +
            "refuses; nothing can be rendered from them",
        );
      }
    }
  }
  return texts;
}
