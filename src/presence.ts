import { lstatSync, readFileSync, readdirSync, type Dirent } from "node:fs";
import { join, posix } from "node:path";

import type { OutputContent } from "./rendering.ts";

/**
 * A path inside a target as this tool looks at it before trusting it: resolved from the
 * form every mapping and the manifest record, inspected without following a symlink,
 * read as text only when that text is valid UTF-8, and counted executable by one bit. A
 * directory is listed in one order on every filesystem and walked without following a
 * symlink, a file to be copied is read with its bit, a parsed JSON value is an object only
 * when it is neither null nor a list, and a failure is a filesystem error only when Node
 * says it came from a system call.
 *
 * Stated once. Onboarding, the Output Writer, the loader and the target mappings each
 * carried copies of their own until AINST-49, and a guard that exists in several copies
 * is one that can be fixed in one of them and not the others.
 */

/**
 * The absolute path of `path`, which is relative to `targetRoot` and written with `/` the
 * way the manifest records it. A machine target's output paths go through `locate`
 * instead, which resolves them into the provider directories (`src/target.ts`).
 */
export function absolute(targetRoot: string, path: string): string {
  return join(targetRoot, ...path.split("/"));
}

export type Presence = "absent" | "file" | "symlink" | "directory" | "other";

/**
 * What is at `absolutePath`, without following a symlink.
 *
 * A symlink has to be told apart from a file here rather than read through. A
 * `CLAUDE.md` symlinked onto `AGENTS.md` is the shape ADR-001 retired and
 * existing repositories may still carry, and migrating it would quietly take the
 * content of a file the refusal message never named.
 */
export function presence(absolutePath: string): Presence {
  let stats;
  try {
    stats = lstatSync(absolutePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "absent";
    throw error;
  }
  if (stats.isSymbolicLink()) return "symlink";
  if (stats.isFile()) return "file";
  if (stats.isDirectory()) return "directory";
  return "other";
}

/** Throws on the first byte sequence that is not UTF-8, rather than substituting U+FFFD. */
const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true });

/**
 * A hand-written file's text, or undefined when it is not valid UTF-8.
 *
 * `readFileSync(path, "utf8")` never fails on a byte it cannot decode: it substitutes
 * U+FFFD and returns. A `CLAUDE.md` written in Latin-1, which an older repository
 * with non-English text may well hold, would therefore be migrated
 * with every non-ASCII character replaced, into a fragment that says it holds the
 * original verbatim, and on into `AGENTS.md`. That is FR-6's failure, "silently discards
 * that content", reached by a decoder rather than by a delete. Each caller refuses such a
 * file rather than converting it: guessing the real encoding is exactly the kind of
 * judgement onboarding hands back to a person everywhere else.
 *
 * A file that cannot be read at all is thrown as the filesystem error it is, rather than
 * reported as an encoding problem it may well not have.
 */
export function readUtf8(absolutePath: string): string | undefined {
  const bytes = readFileSync(absolutePath);
  try {
    return STRICT_UTF8.decode(bytes);
  } catch {
    return undefined;
  }
}

/**
 * Whether a file mode counts as executable: the owner's execute bit, and nothing else of
 * the mode (ADR-010).
 *
 * That is the one bit git records and restores on checkout, and the output is committed
 * beside its source, so any finer distinction would be gone after the first clone and
 * then reported as drift no compile could remove. Here because the source side (the
 * loader reading a skill's resources) and the output side (the Output Writer comparing
 * what is on disk) must agree on it.
 */
export function isExecutableMode(mode: number): boolean {
  return (mode & 0o100) !== 0;
}

/**
 * The entries of a directory, sorted by name.
 *
 * Every reader of a directory whose order reaches the output sorts it the same way, since
 * `readdirSync` returns whatever order the filesystem keeps, and the output has to be the
 * same on every run and on every filesystem (AINST-4).
 */
export function sortedEntries(directory: string): Dirent[] {
  const entries = readdirSync(directory, { withFileTypes: true });
  return entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** Whether a parsed JSON value is an object, which `typeof` alone also says of null and a list. */
export function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The JSON object an integrator writes at the top level of the authoring area, undefined
 * when there is no such file, or why it cannot be used.
 *
 * For the package declaration (ADR-013) and the settings (ADR-011), which are both one
 * object in one file and refuse the same things. A file that is there and cannot be read
 * is a problem and never an absence, since ignoring it would look like a file that took
 * effect. `file` is the name the problem opens with and `shape` the sentence saying what
 * belongs in it. The manifest is not read with this: a person never writes it, and its
 * reader says how to recover one (`src/output-writer.ts`).
 */
export function readJsonObject(
  absolutePath: string,
  file: string,
  shape: string,
): { object: Record<string, unknown> } | { problem: string } | undefined {
  const found = presence(absolutePath);
  if (found === "absent") return undefined;
  if (found !== "file") return { problem: `${file} is a ${found}, not a file. ${shape}` };
  const text = readUtf8(absolutePath);
  if (text === undefined) return { problem: `${file} is not valid UTF-8.` };

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return {
      problem: `${file} is not valid JSON (${error instanceof Error ? error.message : String(error)}). ${shape}`,
    };
  }
  if (!isJsonObject(parsed)) return { problem: `${file} does not hold an object. ${shape}` };
  return { object: parsed };
}

/**
 * Every file below `directory`, as paths relative to it with `/`, or the first symlink
 * found below it, which stops the walk.
 *
 * A skill's files are copied into another tree wherever this is asked: a resource
 * directory into every skill copy (ADR-010), a hand-written skill into the authoring area
 * (ADR-008), a package skill into every machine-level skill directory (ADR-013). What a
 * symlink points at is a third tree none of them names, so each refuses it, and the walk
 * says where it is rather than following it. Sorted at every level (`sortedEntries`).
 * Anything that is neither a
 * file, a directory nor a link (a socket, say) is not content and is skipped.
 */
export function filesBelow(
  directory: string,
  prefix = "",
): { files: string[] } | { symlink: string } {
  const files: string[] = [];
  for (const entry of sortedEntries(join(directory, ...(prefix === "" ? [] : prefix.split("/"))))) {
    const relative = prefix === "" ? entry.name : posix.join(prefix, entry.name);
    if (entry.isSymbolicLink()) return { symlink: relative };
    if (entry.isDirectory()) {
      const nested = filesBelow(directory, relative);
      if ("symlink" in nested) return nested;
      files.push(...nested.files);
    } else if (entry.isFile()) {
      files.push(relative);
    }
  }
  return { files };
}

/** A file this tool copies rather than renders, as every copy of it has to be written. */
export interface CopiedFile {
  /** Text when the file is valid UTF-8, so `--check` can show a diff; bytes otherwise. */
  content: OutputContent;
  /**
   * Whether the source is executable, which every copy then is too: a script is run by
   * path, and a copy without the bit fails with "permission denied" (ADR-010).
   */
  executable: boolean;
}

/** Reads a file to be copied byte for byte with its executable bit (ADR-010, ADR-013). */
export function readCopy(absolutePath: string): CopiedFile {
  const bytes = readFileSync(absolutePath);
  let content: OutputContent;
  try {
    content = STRICT_UTF8.decode(bytes);
  } catch {
    content = new Uint8Array(bytes);
  }
  return { content, executable: isExecutableMode(lstatSync(absolutePath).mode) };
}

/**
 * The errno code of a filesystem error, or undefined for anything else.
 *
 * `code` alone is not enough to recognize one: Node puts a `code` on every `ERR_*`
 * programming error too, and reporting one of those as a problem with the user's
 * target would blame the repository for a defect in this tool. `syscall` is what
 * every `node:fs` error carries and no `ERR_*` error does. Shared by the CLI, which turns
 * such an error into one line about the target, and the Package Reader, which turns one
 * into a problem naming the package (ADR-013).
 */
export function errnoOf(error: unknown): string | undefined {
  if (!(error instanceof Error) || !("syscall" in error)) return undefined;
  const { code } = error as NodeJS.ErrnoException;
  return typeof code === "string" ? code : undefined;
}
