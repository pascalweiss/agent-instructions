/**
 * What the two compilers share: the shape of an output file, and the two pieces of
 * rendering neither of them owns alone.
 *
 * The Rule Compiler held all of this while it was the only compiler
 * (`src/rule-compiler.ts`). The Skill/Subagent/Command Compiler
 * (`src/capability-compiler.ts`, AINST-12) needs the same body normalization and the same
 * `OutputFile` shape, and the
 * Output Writer needs the type without caring which compiler produced it, so a second
 * compiler importing from the first would have made the Rule Compiler a dependency of
 * everything by accident. Extracted before that happened, not after.
 *
 * Nothing here knows a path or a capability kind. This module renders text; naming the
 * file it goes in belongs to whichever compiler produced it.
 */

/**
 * What an output file holds: text for everything this tool renders, and bytes only for a
 * skill's resource file that is not valid UTF-8 (ADR-010), which is copied rather than
 * rendered and may be anything, an image included.
 */
export type OutputContent = string | Uint8Array;

export interface OutputFile {
  /**
   * Relative to a repository's root, or for a machine target relative to a home directory
   * by the provider directory it lies in (`src/target.ts`), always with forward slashes.
   */
  path: string;
  content: OutputContent;
  /**
   * Whether the file is written executable, which only a skill's resource copied from an
   * executable source is (ADR-010). Absent means not executable, which is everything this
   * tool renders.
   */
  executable?: boolean;
  /**
   * The fragment this file was rendered from, for a message that names it. Absent on
   * the two entry files, which are rendered from every fragment rather than from one.
   */
  sourcePath?: string;
}

/**
 * Trims the whitespace a fragment carries around its body and ends it with exactly
 * one newline.
 *
 * The parser hands over everything below the closing `---` verbatim, which starts
 * with the blank line authors leave after the frontmatter. Written as-is, every rules
 * file would open with an empty line and every inlined body would double its
 * neighbours' spacing.
 *
 * The two ends are deliberately not symmetric, so it is worth being exact. Leading
 * whole blank lines go, which leaves indentation on the first content line intact.
 * At the other end every trailing whitespace character goes, including spaces on the
 * last content line, and one newline is put back; a Markdown hard break made of two
 * trailing spaces is therefore lost, which costs nothing because a break at the end
 * of a body has no following line to break onto. Blank lines inside the body stay as
 * authored. A body written with CRLF keeps CRLF on its interior lines and ends with a
 * bare newline: nothing here normalizes line endings, and nothing downstream reads
 * them.
 */
export function normalizeBody(body: string): string {
  const trimmed = body.replace(/^(?:[ \t]*\r?\n)+/, "").replace(/\s+$/, "");
  return trimmed === "" ? "" : `${trimmed}\n`;
}

/** One frontmatter field, in the order it is to be written. */
export interface FrontmatterField {
  key: string;
  value: string;
}

/**
 * The words YAML reads as a boolean or a null even though they are made of letters.
 *
 * Every other non-string type YAML resolves starts with a digit, a dot or a sign, and
 * is therefore already caught by the leading-letter rule below. These are the residue.
 * Matched case-insensitively, since `True` and `NO` are the same tokens, and `y`/`n` are
 * included because YAML 1.1 lists them even where a given parser does not.
 */
const YAML_WORD_SCALARS = /^(?:y|n|yes|no|true|false|on|off|null)$/i;

/**
 * Everything that cannot appear in a plain scalar and has to be escaped in a quoted one.
 *
 * C0 and DEL, the C1 block, and the two Unicode line separators. The last three are the
 * ones an enumeration written from memory misses, which is why this is a named constant
 * used by both functions rather than the same character class typed twice.
 */
const CONTROL_CLASS = "\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029";

/** Whether a value carries one, which decides that it cannot be a plain scalar. */
const CONTROL_CHARACTERS = new RegExp(`[${CONTROL_CLASS}]`);

/** Everything a quoted scalar has to escape: the two quoting characters and the above. */
const ESCAPABLE = new RegExp(`[\\\\"${CONTROL_CLASS}]`, "g");

/**
 * Whether this value can be written as a YAML plain scalar and read back unchanged.
 *
 * Stated as what is safe rather than as a list of what is dangerous, which is the whole
 * point: an enumeration of hazards is only ever as complete as the author's memory of
 * the spec, and the first version of this function enumerated three of YAML's six
 * non-string types and none of its whitespace rules. A value is plain only if it opens
 * with a letter and carries nothing that ends a scalar early.
 *
 * **The leading-letter rule is what makes this safe rather than plausible.** Every type
 * YAML resolves out of a plain scalar other than the words above begins with a digit, a
 * dot or a sign: an integer, a float, `.inf`, `.nan`, a hexadecimal or sexagesimal
 * literal, and, under YAML 1.1, an ISO date. A fragment's name is its file's base name
 * (ADR-001), so `2026-09-13.md` is an ordinary thing to author and would otherwise reach
 * the provider as a date rather than as the name it was given. Every YAML indicator
 * character is a non-letter too, so that case needs no list of its own.
 *
 * The three sequence rules are about where a scalar ends. `: ` is the one that actually
 * happens: the fragment parser splits a frontmatter line on its first colon only, so an
 * authored description is free to contain more (`src/frontmatter.ts`), and
 * descriptions commonly do. A trailing colon is the same case at the end of a line,
 * and whitespace before `#` starts a comment. Both are matched against any whitespace
 * rather than a space, because a tab separates a YAML token exactly as a space does.
 *
 * A control character is refused plain outright, and the class is wider than C0. A tab
 * cannot open a plain scalar's continuation at all, and a line break ends the document's
 * structure; either one turns the generated file into something no provider can parse,
 * which this tool would never see and its user would. YAML counts U+0085, U+2028 and
 * U+2029 as line breaks alongside the ASCII ones, and the C1 block U+0080 to U+009F is
 * not a legal stream character in any style, so all of them belong here rather than only
 * the ones a keyboard produces.
 */
function needsQuoting(value: string): boolean {
  if (value === "" || value !== value.trim()) return true;
  if (CONTROL_CHARACTERS.test(value)) return true;
  if (!/^\p{L}/u.test(value)) return true;
  if (/:\s/.test(value) || value.endsWith(":")) return true;
  if (/\s#/.test(value)) return true;
  return YAML_WORD_SCALARS.test(value);
}

/**
 * Renders one value, plain where that is safe and double-quoted where it is not.
 *
 * Double quotes rather than single ones, because YAML's double-quoted style has real
 * escapes while its single-quoted style has only a doubled quote, so a control character
 * could not be written at all there.
 *
 * **Quoting alone is not enough, which is the whole reason the escapes are exact.** A
 * carriage return or a U+0085 placed in the quotes verbatim parses and then folds to a
 * space, so the value comes back altered with nothing reporting it, and a C1 character
 * is refused by the parser in either style. Escaped, every one of them round-trips
 * exactly. `\xNN` reaches U+00FF and no further, so the two Unicode line separators need
 * the `\uNNNN` form.
 */
function renderValue(value: string): string {
  if (!needsQuoting(value)) return value;

  const escaped = value.replace(
    ESCAPABLE,
    (character) => {
      if (character === "\\") return "\\\\";
      if (character === '"') return '\\"';
      if (character === "\t") return "\\t";
      if (character === "\n") return "\\n";
      if (character === "\r") return "\\r";
      const code = character.charCodeAt(0);
      return code <= 0xff
        ? `\\x${code.toString(16).padStart(2, "0")}`
        : `\\u${code.toString(16).padStart(4, "0")}`;
    },
  );
  return `"${escaped}"`;
}

/**
 * Renders a frontmatter block, delimiters included, ending with a newline.
 *
 * The output is concatenated directly with a normalized body, which is why there is no
 * blank line after the closing delimiter: the probe fixtures AINST-11 verified have
 * none either (`experiments/`), and a body that wants space before it says so itself.
 *
 * `verbatim` is text written after the fields exactly as given, one entry per element:
 * the provider blocks' entries (ADR-009), which this tool copies and never renders, so
 * none of the quoting above applies to them.
 */
export function renderFrontmatter(
  fields: readonly FrontmatterField[],
  verbatim: readonly string[] = [],
): string {
  const lines = [
    ...fields.map(({ key, value }) => `${key}: ${renderValue(value)}`),
    ...verbatim,
  ];
  return `---\n${lines.join("\n")}\n---\n`;
}

/*
 * TOML, for the one artifact that is not Markdown: Codex's subagent definition (ADR-005 as
 * amended in AINST-23). Two string forms are enough for it, a one-line basic string for
 * the name and the description, and a multi-line string for the body. Codex accepts both
 * without a warning (`docs/PROVIDERS.md`, "Codex: machine-level paths").
 */

/**
 * The characters no TOML literal string may hold: every control character but tab, line
 * feed and the carriage return of a CRLF pair, which is why a lone carriage return counts.
 */
const TOML_LITERAL_FORBIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]|\r(?!\n)/;

function tomlEscape(character: string): string {
  switch (character) {
    case "\\":
      return "\\\\";
    case '"':
      return '\\"';
    case "\b":
      return "\\b";
    case "\t":
      return "\\t";
    case "\n":
      return "\\n";
    case "\f":
      return "\\f";
    case "\r":
      return "\\r";
    default:
      return `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`;
  }
}

/** A one-line TOML basic string, quoted and escaped so it reads back unchanged. */
export function renderTomlString(value: string): string {
  return `"${value.replace(/[\\"\u0000-\u001f\u007f]/g, tomlEscape)}"`;
}

/**
 * A multi-line TOML string holding `text` exactly.
 *
 * A literal string (`'''`) when it can be one, because it needs no escaping at all and
 * so reads in the file exactly as it was authored, which matters for a body a person will
 * open. It cannot hold `'''` itself or a control character, and then the text becomes an
 * escaped basic string (`"""`), in which every quote and backslash is escaped and line
 * breaks stay real, so the file is still readable. The newline after the opening
 * delimiter is not part of the value in either form, which is why it is always written.
 */
export function renderTomlMultiline(text: string): string {
  if (!text.includes("'''") && !TOML_LITERAL_FORBIDDEN.test(text)) {
    return `'''\n${text}'''`;
  }
  const escaped = text.replace(/[\\"\u0000-\u0009\u000b-\u001f\u007f]/g, tomlEscape);
  return `"""\n${escaped}"""`;
}
