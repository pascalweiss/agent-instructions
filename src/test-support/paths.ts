import { mkdirSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Paths a test needs, stated once so no test derives them from its own location.
 *
 * A test computing `../` relative to itself is only correct while it sits directly in
 * `src/`; the first test in a subdirectory would silently resolve to the wrong root.
 * The `../../` below is this repository's single statement of that relationship, and
 * it only has to hold for this file.
 *
 * Excluded from the build (`tsconfig.build.json`), so nothing here ships in `dist/`.
 */
export const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

/** Committed test input. Tracked in git, never written to by a test. */
export const fixturesRoot = join(repoRoot, "test", "fixtures");

/** Gitignored root for everything a test run writes. */
export const scratchRoot = join(repoRoot, ".tmp");

/**
 * Creates a fresh directory under `.tmp/` for one test file's output.
 *
 * The caller is expected to remove it again, normally in an `after()` hook. The
 * `.tmp/` root itself is left in place between runs; it is gitignored, so an empty
 * directory there never shows up as a change to commit.
 */
export function makeScratchDir(prefix: string): string {
  mkdirSync(scratchRoot, { recursive: true });
  return mkdtempSync(join(scratchRoot, `${prefix}-`));
}
