import assert from "node:assert/strict";

import type { OutputContent } from "../rendering.ts";

/**
 * An output file's content as text, failing the test if it is bytes.
 *
 * Everything this tool renders is text; only a skill's resource file that is not valid
 * UTF-8 is carried as bytes (ADR-010). A test reading rendered output wants the text, and
 * getting bytes there is a failure worth naming rather than a type to cast away.
 */
export function textOf(content: OutputContent | undefined): string {
  assert.equal(typeof content, "string", "expected text output, found bytes");
  return content as string;
}
