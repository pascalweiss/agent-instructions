import {
  isProvider,
  PROVIDERS,
  type BlockLine,
  type Provider,
  type RawProviderBlock,
} from "./provider-blocks.ts";

/**
 * Frontmatter parsing for the fragment format ADR-001, ADR-005 and ADR-009 define.
 *
 * Deliberately not a YAML parser. The format has four fields of its own, all of them
 * scalars or a flat list of strings, plus one block per provider whose lines this module
 * collects without reading them (ADR-009), and this package has no runtime dependencies
 * (README, "Install"), which a general YAML library would end. The cost of that
 * choice is paid here, by being strict rather than lenient: anything this parser does
 * not positively recognize is an error naming the line, never a silent default. A
 * fragment that YAML would accept and this parser rejects is a fragment whose author
 * gets told so, which is the failure mode worth having.
 */

/** The four capability kinds `docs/REQUIREMENTS.md` §1.2 names. */
export const FRAGMENT_KINDS = ["rule", "skill", "command", "subagent"] as const;

export type FragmentKind = (typeof FRAGMENT_KINDS)[number];

/** The default `kind` when frontmatter omits it (ADR-005). */
export const DEFAULT_KIND: FragmentKind = "rule";

/** The default `core` when frontmatter omits it (ADR-001). */
export const DEFAULT_CORE = false;

/**
 * The kinds whose `description` is not optional (AINST-10).
 *
 * Both are invoked rather than auto-loaded, and on every provider the description is
 * what decides whether the invocation happens at all (`docs/PROVIDERS.md`, "Skills",
 * "Subagents"). A Skill or Subagent
 * without one is authored content nothing can reach, which is why it is refused here
 * rather than compiled with a blank field.
 *
 * `kind: command` is deliberately absent: a command is invoked by its name, so a
 * description is useful there and not load-bearing.
 */
const KINDS_REQUIRING_DESCRIPTION: readonly FragmentKind[] = ["skill", "subagent"];

export interface Frontmatter {
  kind: FragmentKind;
  /**
   * Whether a `kind: rule` fragment belongs in Claude Code's entry file rather than
   * in its rules directory (ADR-001). Placement only: every rule reaches every
   * provider either way.
   */
  core: boolean;
  /**
   * What a provider shows to decide whether to invoke this fragment.
   *
   * Optional on the type rather than defaulted, because it is genuinely absent for a
   * `kind: rule` fragment (where it is refused outright) and for a `kind: command` one,
   * unlike `kind` and `core`, which always have a meaningful value.
   */
  description?: string;
  tags: readonly string[];
  /**
   * The provider blocks, in the order they were written, their lines not yet split into
   * entries: how a block's keys are read depends on the file it lands in, which is the
   * mappings' knowledge rather than this module's (`src/capability-compiler.ts`).
   */
  blocks: readonly RawProviderBlock[];
}

export interface ParsedFragmentFile {
  frontmatter: Frontmatter;
  /** Everything after the closing delimiter, verbatim. */
  body: string;
}

/**
 * A frontmatter or body problem, carrying the line it was found on.
 *
 * The file name is deliberately absent: this module is handed content, not a path, so
 * naming the file is the loader's job (`src/fragments.ts`), which is the only layer
 * that knows it.
 */
export class FrontmatterError extends Error {
  readonly line: number;

  constructor(message: string, line: number) {
    super(`line ${line}: ${message}`);
    this.name = "FrontmatterError";
    this.line = line;
  }
}

const DELIMITER = "---";

function isKind(value: string): value is FragmentKind {
  return (FRAGMENT_KINDS as readonly string[]).includes(value);
}

/**
 * Strips one layer of matching quotes, so `tags: ["a", 'b']` reads the same as
 * `tags: [a, b]`. Nothing else about quoting is supported, and nothing else needs to
 * be: a tag is a short identifier, not prose.
 */
function unquote(value: string): string {
  const first = value[0];
  if (
    value.length >= 2 &&
    (first === '"' || first === "'") &&
    value.endsWith(first)
  ) {
    return value.slice(1, -1);
  }
  return value;
}

function parseInlineList(value: string, line: number): string[] {
  const inner = value.slice(1, -1).trim();
  if (inner === "") return [];

  return inner.split(",").map((entry) => {
    const tag = unquote(entry.trim());
    if (tag === "") {
      throw new FrontmatterError("tags contains an empty entry", line);
    }
    return tag;
  });
}

/**
 * Reads `description`'s value: one line of prose, not an identifier.
 *
 * `unquote` is deliberately not reused. Its "first and last character are the same
 * quote" rule is safe for a tag, which is one short word, and unsafe for prose, where a
 * sentence that happens to open and close with a quote would lose a character at each
 * end with nothing reporting it. That is the silent rewrite this module's header refuses
 * to do, so a quoted description has to be quoted properly and anything else is the
 * author's to fix.
 */
function parseDescription(value: string, line: number): string {
  const quote = value[0];
  let text = value;

  if (quote === '"' || quote === "'") {
    if (value.length < 2 || !value.endsWith(quote)) {
      throw new FrontmatterError(
        `description opens with ${quote} and never closes with it`,
        line,
      );
    }
    text = value.slice(1, -1);
    if (text.includes(quote)) {
      throw new FrontmatterError(
        `description is wrapped in ${quote} and contains another one, so where it ` +
          "ends is ambiguous. Drop the wrapping quotes, or the inner ones.",
        line,
      );
    }
  } else if (/^[>|][-+]?$/.test(value)) {
    // YAML's block scalars. This format has no multi-line description, and the
    // continuation line would be read as a key line and reported somewhere the author
    // cannot connect to the cause, so the indicator is refused where they wrote it.
    throw new FrontmatterError(
      `description must be one line, and ${JSON.stringify(value)} is YAML's ` +
        "multi-line indicator, which this format does not support",
      line,
    );
  }

  // Trimmed, so quoted whitespace is as empty as nothing at all. Unquoted values arrive
  // trimmed already; `description: "   "` is the case this catches.
  if (text.trim() === "") {
    throw new FrontmatterError("description is empty", line);
  }

  return text;
}

/**
 * Collects the lines of a provider block, starting after the line holding its key.
 *
 * A block is every following line that is indented or blank, up to the first that is
 * neither, and trailing blank lines are not part of it. The first non-blank line sets the
 * base indentation, which every other line has to reach and which is removed; nothing
 * else about a line is touched (ADR-009). Tabs are refused as indentation, which YAML
 * forbids and which would make "at least as deep" ambiguous.
 *
 * Returns the block and the index of its last line, so the caller resumes after it.
 */
function collectBlock(
  provider: Provider,
  frontmatterLines: readonly string[],
  keyIndex: number,
  firstFrontmatterLine: number,
): { block: RawProviderBlock; lastIndex: number } {
  const keyLine = firstFrontmatterLine + keyIndex;

  let end = keyIndex + 1;
  while (end < frontmatterLines.length) {
    const candidate = frontmatterLines[end] ?? "";
    if (candidate.trim() !== "" && !/^[ \t]/.test(candidate)) break;
    end += 1;
  }
  let last = end - 1;
  while (last > keyIndex && (frontmatterLines[last] ?? "").trim() === "") last -= 1;

  const raw = frontmatterLines.slice(keyIndex + 1, last + 1);
  const first = raw.find((text) => text.trim() !== "");
  if (first === undefined) {
    throw new FrontmatterError(
      `the ${provider}: block holds nothing. Indent the fields it passes through below ` +
        "it, or drop the key.",
      keyLine,
    );
  }
  const base = first.length - first.trimStart().length;

  const lines: BlockLine[] = raw.map((text, offset) => {
    const line = keyLine + 1 + offset;
    if (text.trim() === "") return { text: "", line };
    const indent = text.slice(0, text.length - text.trimStart().length);
    if (indent.includes("\t")) {
      throw new FrontmatterError(
        `the ${provider}: block is indented with a tab. Indent it with spaces.`,
        line,
      );
    }
    if (indent.length < base) {
      throw new FrontmatterError(
        `this line of the ${provider}: block is indented less than the block's first ` +
          "line, so it is not clear which entry it belongs to",
        line,
      );
    }
    return { text: text.slice(base), line };
  });

  return { block: { provider, line: keyLine, lines }, lastIndex: last };
}

function parseBoolean(key: string, value: string, line: number): boolean {
  if (value === "true") return true;
  if (value === "false") return false;
  throw new FrontmatterError(
    `${key} must be true or false, found ${JSON.stringify(value)}`,
    line,
  );
}

/**
 * Splits a fragment file into its frontmatter block and its body.
 *
 * Returns the frontmatter lines together with the 1-based number of the file's first
 * frontmatter line, so every error this module raises points at a real line in the
 * file the author opens.
 */
function split(content: string): {
  frontmatterLines: string[];
  firstFrontmatterLine: number;
  body: string;
} {
  const lines = content.split("\n");

  if (lines[0]?.trim() !== DELIMITER) {
    throw new FrontmatterError(
      `a fragment must open with ${DELIMITER} on its first line`,
      1,
    );
  }

  const closing = lines.findIndex(
    (line, index) => index > 0 && line.trim() === DELIMITER,
  );
  if (closing === -1) {
    throw new FrontmatterError(
      `the frontmatter block is never closed by a ${DELIMITER} line`,
      lines.length,
    );
  }

  return {
    frontmatterLines: lines.slice(1, closing),
    firstFrontmatterLine: 2,
    body: lines.slice(closing + 1).join("\n"),
  };
}

/**
 * Parses a whole fragment file.
 *
 * Throws `FrontmatterError` on anything unrecognized. The caller decides whether that
 * ends the run or is collected and reported alongside the fragments that did load;
 * the loader does the latter.
 */
export function parseFragmentFile(content: string): ParsedFragmentFile {
  const { frontmatterLines, firstFrontmatterLine, body } = split(content);

  let kind: FragmentKind | undefined;
  let tags: string[] | undefined;

  // `core` and `description` carry the line they were read on, because the rules
  // governing both depend on `kind` as well, and `kind` may appear after either of
  // them. So the check runs once the whole block is read, and still points at the field
  // the author has to change rather than at the end of the frontmatter.
  let core: { value: boolean; line: number } | undefined;
  let description: { value: string; line: number } | undefined;

  // Set while a block list is open, so its `- entry` lines know which key they belong
  // to. Any non-entry line closes it again.
  let openList: string[] | undefined;

  const blocks: RawProviderBlock[] = [];

  for (let offset = 0; offset < frontmatterLines.length; offset += 1) {
    const raw = frontmatterLines[offset] ?? "";
    const line = firstFrontmatterLine + offset;
    const trimmed = raw.trim();

    if (trimmed === "" || trimmed.startsWith("#")) continue;

    if (trimmed.startsWith("- ") || trimmed === "-") {
      if (openList === undefined) {
        throw new FrontmatterError(
          "a list entry appears before any key that could hold it",
          line,
        );
      }
      const tag = unquote(trimmed.slice(1).trim());
      if (tag === "") {
        throw new FrontmatterError("tags contains an empty entry", line);
      }
      openList.push(tag);
      continue;
    }

    openList = undefined;

    const separator = trimmed.indexOf(":");
    if (separator === -1) {
      throw new FrontmatterError(
        `expected a "key: value" line, found ${JSON.stringify(trimmed)}`,
        line,
      );
    }

    const key = trimmed.slice(0, separator).trim();
    const value = trimmed.slice(separator + 1).trim();

    if (isProvider(key)) {
      if (blocks.some((block) => block.provider === key)) {
        throw new FrontmatterError(`the ${key}: block appears more than once`, line);
      }
      if (value !== "") {
        throw new FrontmatterError(
          `${key}: takes an indented block of fields on the lines below it, not a ` +
            "value on its own line",
          line,
        );
      }
      const { block, lastIndex } = collectBlock(
        key,
        frontmatterLines,
        offset,
        firstFrontmatterLine,
      );
      blocks.push(block);
      offset = lastIndex;
      continue;
    }

    switch (key) {
      case "kind": {
        if (kind !== undefined) {
          throw new FrontmatterError("kind is set more than once", line);
        }
        if (!isKind(value)) {
          throw new FrontmatterError(
            `kind must be one of ${FRAGMENT_KINDS.join(", ")}, found ${JSON.stringify(value)}`,
            line,
          );
        }
        kind = value;
        break;
      }
      case "core": {
        if (core !== undefined) {
          throw new FrontmatterError("core is set more than once", line);
        }
        core = { value: parseBoolean(key, value, line), line };
        break;
      }
      case "description": {
        if (description !== undefined) {
          throw new FrontmatterError("description is set more than once", line);
        }
        // Only the first colon separates the key from the value, so a description is
        // free to contain one of its own and arrives here whole.
        description = { value: parseDescription(value, line), line };
        break;
      }
      case "tags": {
        if (tags !== undefined) {
          throw new FrontmatterError("tags is set more than once", line);
        }
        if (value === "") {
          // A block list follows on the next lines, or the key is simply empty.
          tags = [];
          openList = tags;
        } else if (value.startsWith("[") && value.endsWith("]")) {
          tags = parseInlineList(value, line);
        } else {
          throw new FrontmatterError(
            "tags must be a list, either inline as [a, b] or as indented - entries",
            line,
          );
        }
        break;
      }
      default:
        // The hint is the whole reason ADR-009 exists: a field one provider reads is
        // legitimate, and the place for it is that provider's block rather than the top
        // level, where a typo has to stay an error.
        throw new FrontmatterError(
          `unknown frontmatter key ${JSON.stringify(key)}. A field only one provider ` +
            `reads goes into that provider's block (${PROVIDERS.map((name) => `${name}:`).join(", ")}) ` +
            "on a skill, command or subagent fragment.",
          line,
        );
    }
  }

  if (body.trim() === "") {
    throw new FrontmatterError(
      "a fragment has no body below its frontmatter",
      firstFrontmatterLine + frontmatterLines.length,
    );
  }

  const resolvedKind = kind ?? DEFAULT_KIND;

  // `core` is a placement flag for Claude Code's entry file, and no provider loads one
  // of these kinds' bodies at session start, only its name and description, so there is
  // no entry file for the body to be placed in (ADR-005; `docs/PROVIDERS.md`, "Skills:
  // convergence", "Subagents: convergence", "Commands: convergence"). Ignoring the field
  // would let an author believe the body reaches every session when nothing reads it until
  // the fragment is invoked.
  if (core?.value === true && resolvedKind !== "rule") {
    throw new FrontmatterError(
      `core has no meaning for a kind: ${resolvedKind} fragment, because no provider ` +
        "loads its body at session start and there is no entry file to place it in. " +
        "Drop core, or move the content that must reach every session into a kind: " +
        "rule fragment.",
      core.line,
    );
  }

  if (
    description === undefined &&
    KINDS_REQUIRING_DESCRIPTION.includes(resolvedKind)
  ) {
    // No field to point at, so this names the closing `---`, the same line the
    // missing-body error above reports.
    throw new FrontmatterError(
      `a kind: ${resolvedKind} fragment must carry a description, which is what every ` +
        "provider shows to decide whether to invoke it. Without one the body is " +
        "authored but unreachable.",
      firstFrontmatterLine + frontmatterLines.length,
    );
  }

  // The mirror of the `core` rule above: a rule is concatenated into an entry file as
  // prose, and no provider reads a description there, so the field would silently go
  // nowhere.
  if (description !== undefined && resolvedKind === "rule") {
    throw new FrontmatterError(
      "description has no meaning for a kind: rule fragment, whose body is loaded as " +
        "prose with nothing reading a description. Drop it, or say what this is in " +
        "the body itself.",
      description.line,
    );
  }

  // A rule's body is loaded at session start by every provider, and FR-3 and FR-4 require
  // it to reach all of them the same way. A block would either go nowhere, since
  // `AGENTS.md` has no frontmatter, or make one provider's rules differ from the others'
  // (ADR-009).
  const ruleBlock = blocks[0];
  if (ruleBlock !== undefined && resolvedKind === "rule") {
    throw new FrontmatterError(
      `a kind: rule fragment cannot carry a ${ruleBlock.provider}: block. A rule reaches ` +
        "every provider the same way (FR-3, FR-4), and three of them read it from " +
        "AGENTS.md, which has no frontmatter to put the block in.",
      ruleBlock.line,
    );
  }

  return {
    frontmatter: {
      kind: resolvedKind,
      core: core?.value ?? DEFAULT_CORE,
      ...(description === undefined ? {} : { description: description.value }),
      tags: tags ?? [],
      blocks,
    },
    body,
  };
}
