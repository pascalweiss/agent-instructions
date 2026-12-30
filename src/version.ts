import { readFileSync } from "node:fs";

/**
 * This package's own root directory.
 *
 * Resolved from the module's own URL, which puts the root one level up both from
 * `src/version.ts` (tests, run straight from source) and from `dist/version.js`
 * (the installed CLI), so no build-time path substitution is needed.
 */
const packageRoot = new URL("../", import.meta.url);

/** Reads the version this package declares in its own `package.json`. */
export function readPackageVersion(): string {
  const raw = readFileSync(new URL("package.json", packageRoot), "utf8");
  const parsed: unknown = JSON.parse(raw);

  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !("version" in parsed) ||
    typeof parsed.version !== "string"
  ) {
    throw new Error("package.json declares no version string");
  }

  return parsed.version;
}
