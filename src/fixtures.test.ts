import assert from "node:assert/strict";
import {
  cpSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";

import { MANIFEST_VERSION } from "./output-writer.ts";
import { fixturesRoot, makeScratchDir, repoRoot } from "./test-support/paths.ts";

const sampleFragment = join(
  "sample-repo",
  ".agent-instructions",
  "example.md",
);
const sampleManifest = join(
  "sample-repo",
  ".agent-instructions",
  "manifest.json",
);

let scratch: string;

before(() => {
  scratch = makeScratchDir("fixtures");
});

after(() => {
  rmSync(scratch, { recursive: true, force: true });
});

test("the committed sample authoring area is readable as test input", () => {
  const manifest: unknown = JSON.parse(
    readFileSync(join(fixturesRoot, sampleManifest), "utf8"),
  );

  // The schema AINST-5 settled (ADR-007 named the file, not its fields). The fixture
  // is an empty manifest on purpose: a test compiling this area starts from a target
  // this tool has never written to.
  assert.deepEqual(manifest, { version: MANIFEST_VERSION, generated: [] });
});

/**
 * A NUL byte makes git treat a source file as binary, which silently costs every
 * text tool that matters: no diff, no blame, no merge resolution, no review. One
 * reached `src/fragments.ts` through AINST-3 and survived two reviews there, because
 * it looked like an ordinary space and the compiler never cared (AINST-15).
 */
test("no TypeScript source file contains a NUL byte", () => {
  const sourceDir = join(repoRoot, "src");

  for (const entry of readdirSync(sourceDir, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".ts")) continue;

    const path = join(entry.parentPath, entry.name);
    assert.ok(
      !readFileSync(path).includes(0),
      `${path} contains a NUL byte, so git handles it as binary`,
    );
  }
});

test("a test writes its own output to the scratch directory, never to the fixture", () => {
  const target = join(scratch, "sample-repo");
  cpSync(join(fixturesRoot, "sample-repo"), target, { recursive: true });

  writeFileSync(join(target, ".agent-instructions", "example.md"), "mutated\n");

  assert.equal(
    readFileSync(join(target, ".agent-instructions", "example.md"), "utf8"),
    "mutated\n",
  );
  assert.match(
    readFileSync(join(fixturesRoot, sampleFragment), "utf8"),
    /^---\n/,
  );
});
