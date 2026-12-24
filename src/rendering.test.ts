import assert from "node:assert/strict";
import { test } from "node:test";

import { normalizeBody, renderFrontmatter } from "./rendering.ts";

/*
 * `normalizeBody`. These were the Rule Compiler's tests while it was the only caller and
 * the function was private to it; AINST-12 exported it for the second compiler, so they
 * moved here, where the code is. What stayed behind is the Rule Compiler's own stake in
 * it, that a rules file holds the normalized body.
 *
 * The two ends are deliberately not symmetric, which is why each is pinned separately.
 */

test("a normalized body starts at its first content line, so it abuts a delimiter", () => {
  assert.equal(normalizeBody("\n\n# Heading\n\nText\n\n"), "# Heading\n\nText\n");
});

test("blank lines around a body are normalized, blank lines inside it are kept", () => {
  assert.equal(
    normalizeBody(
      "\n\n  \n# Messy\n\n\nTwo blank lines above survive.\n  indented last line   \n\n\n",
    ),
    "# Messy\n\n\nTwo blank lines above survive.\n  indented last line\n",
  );
});

test("indentation on the first content line survives normalization", () => {
  assert.equal(normalizeBody("\n\n    quoted first line\n"), "    quoted first line\n");
});

test("a CRLF body keeps its interior line endings and ends with one newline", () => {
  assert.equal(
    normalizeBody("\r\n# Title\r\n\r\nBody.\r\n\r\n"),
    "# Title\r\n\r\nBody.\n",
  );
});

test("a body that is nothing but whitespace normalizes to the empty string", () => {
  assert.equal(normalizeBody("\n\n   \n\n"), "");
});

test("a frontmatter block closes with a delimiter and nothing after it", () => {
  assert.equal(
    renderFrontmatter([
      { key: "name", value: "deploy" },
      { key: "description", value: "Publishes a release." },
    ]),
    "---\nname: deploy\ndescription: Publishes a release.\n---\n",
  );
});

test("the field order is the caller's, not alphabetical", () => {
  assert.equal(
    renderFrontmatter([
      { key: "description", value: "Attacks a change." },
      { key: "mode", value: "subagent" },
    ]),
    "---\ndescription: Attacks a change.\nmode: subagent\n---\n",
  );
});

/**
 * Reads back a single-field frontmatter block, the way a provider's YAML parser would.
 *
 * This is the test that matters, and its absence is what let three separate defects
 * through the first time: every other case here asserts the exact string the
 * implementation produces, which is a restatement of `needsQuoting`'s branches rather
 * than a check of the property the module exists for. A tab in a description, a value
 * YAML resolves as a date, and a carriage return were all invisible to that and are all
 * caught by this.
 *
 * Hand-written rather than a YAML library, because this package ships no dependency of
 * any kind, runtime or otherwise, and adding the first one is a decision to raise rather
 * than a step to take inside a feature (`AGENTS.md`). It parses only the two styles
 * `renderValue` emits and **refuses everything else**, which is what keeps it honest: it
 * cannot accidentally accept a shape a real parser would reject, because it accepts a
 * shape at all only by recognizing it.
 */
function readBackSingleField(block: string): { key: string; value: string } {
  const lines = block.split("\n");
  assert.equal(lines[0], "---", "no opening delimiter");
  assert.equal(lines[2], "---", "the field did not occupy exactly one line");
  assert.equal(lines[3], "", "nothing may follow the closing delimiter");

  const line = lines[1] ?? "";
  const separator = line.indexOf(": ");
  assert.ok(separator > 0, `no "key: value" separator in ${JSON.stringify(line)}`);
  const key = line.slice(0, separator);
  const raw = line.slice(separator + 2);

  if (!raw.startsWith('"')) {
    // A plain scalar. Everything below is what YAML would do to it rather than what
    // was meant, so the assertions are refusals: if any of them fires, the value
    // should have been quoted.
    assert.ok(!/[\u0000-\u001f\u007f]/.test(raw), "a control character went out plain");
    assert.ok(/^\p{L}/u.test(raw), "a plain scalar that YAML would not read as a string");
    assert.ok(!/:\s/.test(raw) && !raw.endsWith(":"), "a plain scalar ends early at a colon");
    assert.ok(!/\s#/.test(raw), "a plain scalar ends early at a comment");
    assert.ok(
      !/^(?:y|n|yes|no|true|false|on|off|null)$/i.test(raw),
      "a plain scalar YAML reads as a boolean or a null",
    );
    return { key, value: raw };
  }

  assert.ok(raw.endsWith('"'), "a quoted scalar is never closed");
  const inner = raw.slice(1, -1);
  let value = "";
  for (let index = 0; index < inner.length; index += 1) {
    const character = inner[index];
    if (character !== "\\") {
      assert.notEqual(character, '"', "an unescaped quote closes the scalar early");
      value += character;
      continue;
    }
    const escape = inner[(index += 1)];
    // `\xNN` reaches U+00FF and no further, so anything above it arrives as `\uNNNN`.
    for (const [marker, width] of [
      ["x", 2],
      ["u", 4],
    ] as const) {
      if (escape !== marker) continue;
      const code = inner.slice(index + 1, index + 1 + width);
      assert.match(
        code,
        new RegExp(`^[0-9a-f]{${width}}$`),
        `a broken \\${marker} escape`,
      );
      value += String.fromCharCode(Number.parseInt(code, 16));
      index += width;
    }
    if (escape === "x" || escape === "u") continue;
    const simple: Record<string, string> = {
      "\\": "\\",
      '"': '"',
      t: "\t",
      n: "\n",
      r: "\r",
    };
    const decoded = escape === undefined ? undefined : simple[escape];
    assert.ok(decoded !== undefined, `unknown escape \\${escape ?? "<end>"}`);
    value += decoded;
  }
  return { key, value };
}

/** Every value below must survive `renderFrontmatter` and come back identical. */
function assertRoundTrip(value: string, label: string): void {
  const read = readBackSingleField(renderFrontmatter([{ key: "description", value }]));
  assert.equal(read.key, "description", label);
  assert.equal(read.value, value, `${label} did not survive the round trip`);
}

/*
 * The round trip above proves a value comes back unchanged, but its reader has to know
 * what a plain scalar may hold in order to refuse one, so it restates part of the rule
 * it is checking. This test does not: it asserts the rendered style directly for every
 * character YAML cannot carry in a plain scalar, so widening or narrowing the predicate
 * is visible here whatever the reader believes.
 */
test("every character YAML cannot hold plain forces the quotes", () => {
  const hazards: Record<string, number> = {
    "start of heading": 0x01,
    tab: 0x09,
    "line feed": 0x0a,
    "carriage return": 0x0d,
    delete: 0x7f,
    "C1 padding character": 0x80,
    "next line": 0x85,
    "C1 application program command": 0x9f,
    "line separator": 0x2028,
    "paragraph separator": 0x2029,
  };

  for (const [label, code] of Object.entries(hazards)) {
    const character = String.fromCharCode(code);
    const value = `alpha${character}beta`;
    const where = `${label} (U+${code.toString(16).padStart(4, "0").toUpperCase()})`;

    // The field's own line, since the block's delimiters contribute line breaks of
    // their own and a rendered `\n` must not be mistaken for one of those.
    const [, line] = renderFrontmatter([{ key: "description", value }]).split("\n");

    assert.match(line ?? "", /^description: "/, `${where} was emitted plain`);
    // And escaped rather than merely quoted: unescaped, U+0085 folds to a space and a
    // C1 character is refused by the parser in either style.
    assert.ok(
      !(line ?? "").includes(character),
      `${where} reached the output verbatim inside the quotes`,
    );
  }
});

test("every hazardous value survives being rendered and read back", () => {
  const cases: Record<string, string> = {
    // The three the exact-string tests missed, each verified against a real YAML
    // parser while reviewing AINST-12: all three produced a file that failed to scan.
    "interior tab": "Runs the job\tthen reports",
    "colon then tab": "Reads a token:\tthen uses it",
    "tab before a comment marker": "Runs it\t#now",
    // A carriage return is a YAML line break, and inside quotes an unescaped one folds
    // to a space, so this fails unless the escape is exact rather than merely quoted.
    "carriage return": "line one\rline two",
    "newline": "line one\nline two",
    "other control character": "ding\u0007dong",
    // Not C0, and every one of them found by a review of the first version of this
    // predicate, which enumerated the hazards a keyboard produces and stopped there.
    // Plain, all four fail to scan; quoted but unescaped, U+0085 folds to a space and
    // the C1 character is refused outright, so only an exact escape round-trips.
    "next line": "alpha\u0085beta",
    "line separator": "alpha\u2028beta",
    "paragraph separator": "alpha\u2029beta",
    "a C1 control character": "alpha\u0081beta",
    // The types a plain scalar would resolve to.
    "iso date": "2026-09-13",
    "sexagesimal": "12:30",
    "hexadecimal": "0x1F",
    "leading-dot float": ".5",
    "infinity": ".inf",
    "not a number": ".nan",
    "underscored integer": "1_000",
    "boolean word": "true",
    "shouting boolean word": "NO",
    "one-letter boolean word": "y",
    "null word": "null",
    // Where a scalar ends.
    "colon and space": "Use when a release is due: build, tag, publish.",
    "trailing colon": "Answers this:",
    "comment marker": "Runs it #now",
    // Quoting mechanics.
    "double quote": 'Use when the user says "go"',
    "backslash": "Reads C:\\tmp\\x",
    "both": 'Reads "C:\\tmp": the log',
    // Ordinary values, which must survive too and are the reason quoting is not
    // applied unconditionally.
    "a sentence": "Merges the MR, then closes the ticket.",
    "an identifier": "close-ticket",
    "flow indicators": "Use [a, b] and {c} together",
    "a non-ASCII letter": "\u00dcbersetzt einen kurzen Text",
  };

  for (const [label, value] of Object.entries(cases)) {
    assertRoundTrip(value, label);
  }
});

/*
 * The exact-string cases below are kept alongside the round trip rather than replaced by
 * it. They pin something a round trip cannot express: that the common case stays
 * *unquoted*, so a generated file is still one a human reads comfortably. The first is
 * the hazard that actually happens: a fragment's frontmatter is split on its first colon
 * only (`src/frontmatter.ts`), so an authored description is free to contain more.
 */

test("a description containing a colon is quoted rather than truncated", () => {
  const rendered = renderFrontmatter([
    {
      key: "description",
      value: "Use when a release is due: build, tag, publish.",
    },
  ]);

  assert.equal(
    rendered,
    '---\ndescription: "Use when a release is due: build, tag, publish."\n---\n',
  );
});

test("a description ending in a colon is quoted too", () => {
  assert.match(
    renderFrontmatter([{ key: "description", value: "Answers this:" }]),
    /description: "Answers this:"/,
  );
});

test("an inner double quote is escaped inside the quoted form", () => {
  assert.equal(
    renderFrontmatter([
      { key: "description", value: 'Use when the user says "go": run it.' },
    ]),
    '---\ndescription: "Use when the user says \\"go\\": run it."\n---\n',
  );
});

test("a backslash is escaped once the value needs quoting for another reason", () => {
  // A backslash alone is harmless: plain style has no escapes, so `C:\tmp` is already
  // the string it looks like. It only has to be escaped where something else forced the
  // quotes, and then leaving it alone would start an escape sequence of its own.
  assert.equal(
    renderFrontmatter([{ key: "description", value: "Reads C:\\tmp\\x" }]),
    "---\ndescription: Reads C:\\tmp\\x\n---\n",
  );
  assert.equal(
    renderFrontmatter([{ key: "description", value: 'Reads "C:\\tmp": the log' }]),
    '---\ndescription: "Reads \\"C:\\\\tmp\\": the log"\n---\n',
  );
});

test("a value opening with an indicator character is quoted", () => {
  for (const value of ["- dash", "> quote", "#hash", "@at", "*star", "%pct"]) {
    assert.match(
      renderFrontmatter([{ key: "description", value }]),
      /^---\ndescription: "/,
      `${value} was emitted plain`,
    );
  }
});

test("a trailing comment marker is quoted", () => {
  assert.match(
    renderFrontmatter([{ key: "description", value: "Runs it #now" }]),
    /description: "Runs it #now"/,
  );
});

/*
 * A fragment's name is its file's base name (ADR-001), and nothing stops that being
 * `true.md` or `2026.md`. Emitted plain, YAML reads those as a boolean and a number,
 * so the provider is handed something other than the name it was given.
 */

test("a name YAML would read as a boolean is quoted back into a string", () => {
  for (const value of ["true", "False", "no", "ON", "null", "~"]) {
    assert.match(
      renderFrontmatter([{ key: "name", value }]),
      new RegExp(`name: "${value}"`),
      `${value} was emitted plain`,
    );
  }
});

test("a name YAML would read as a number is quoted back into a string", () => {
  for (const value of ["2026", "-3", "1.5", "1e6"]) {
    assert.match(
      renderFrontmatter([{ key: "name", value }]),
      new RegExp(`name: "${value.replace("-", "\\-")}"`),
      `${value} was emitted plain`,
    );
  }
});

test("an ordinary word is not quoted, so the common case stays readable", () => {
  assert.equal(
    renderFrontmatter([{ key: "name", value: "close-ticket" }]),
    "---\nname: close-ticket\n---\n",
  );
});

test("an ordinary sentence with a comma and a period is not quoted either", () => {
  assert.equal(
    renderFrontmatter([
      { key: "description", value: "Merges the MR, then closes the ticket." },
    ]),
    "---\ndescription: Merges the MR, then closes the ticket.\n---\n",
  );
});
