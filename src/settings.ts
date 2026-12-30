import { join } from "node:path";

import { AUTHORING_AREA } from "./fragments.ts";
import { readJsonObject } from "./presence.ts";

/**
 * What an authoring area asks of its own compile, beyond its fragments (ADR-011).
 *
 * A file of its own rather than a frontmatter field, because it is about the whole output
 * and no one fragment could carry it, and rather than an option on the command line,
 * because a repository's pipeline and everybody compiling it have to get the same answer.
 */

/** The settings' file name, at the top level of the authoring area. */
export const SETTINGS_FILE = "settings.json";

/** The one key the file takes so far. */
const REQUIRE_CODEX_DEFAULT_LIMIT = "requireCodexDefaultLimit";

export interface Settings {
  /**
   * Whether an `AGENTS.md` larger than Codex reads by default refuses the compile
   * instead of being a note (FR-34).
   */
  readonly requireCodexDefaultLimit: boolean;
}

const SHAPE =
  `${SETTINGS_FILE} holds one object, {"${REQUIRE_CODEX_DEFAULT_LIMIT}": true}, and takes ` +
  "no other key (ADR-011).";

/**
 * Raised when the settings cannot be used as they stand. Its message is written for the
 * person who ran the command, and it is raised before anything is planned.
 */
export class SettingsProblemError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SettingsProblemError";
  }
}

/**
 * The settings of the authoring area at `root`; without a file, every one is off.
 *
 * @throws {SettingsProblemError} for a file that is not the shape above. A misspelt key
 *   that was ignored would leave the author believing in a check that never runs.
 */
export function readSettings(root: string): Settings {
  const path = join(root, AUTHORING_AREA, SETTINGS_FILE);
  const read = readJsonObject(path, path, SHAPE);
  if (read === undefined) return { requireCodexDefaultLimit: false };
  if ("problem" in read) throw new SettingsProblemError(read.problem);

  const unknown = Object.keys(read.object).find(
    (key) => key !== REQUIRE_CODEX_DEFAULT_LIMIT,
  );
  if (unknown !== undefined) {
    throw new SettingsProblemError(
      `${path} has the key "${unknown}", which is no setting. ${SHAPE}`,
    );
  }
  const value = read.object[REQUIRE_CODEX_DEFAULT_LIMIT];
  if (value !== undefined && typeof value !== "boolean") {
    throw new SettingsProblemError(
      `${path} sets "${REQUIRE_CODEX_DEFAULT_LIMIT}" to something other than true or ` +
        `false. ${SHAPE}`,
    );
  }
  return { requireCodexDefaultLimit: value ?? false };
}
