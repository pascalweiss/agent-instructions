import {
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { join } from "node:path";

import { MACHINE_ROOT_VARIABLE } from "../global-locations.ts";
import {
  resolveMachineLocations,
  type Environment,
  type MachineLocations,
} from "../machine-locations.ts";
import { MANIFEST_PATH } from "../output-writer.ts";
import { machineTarget, type MachineTarget } from "../target.ts";
import { fixturesRoot } from "./paths.ts";

/**
 * Building a target a test may write to, and looking at one afterwards, stated once.
 *
 * Copying a target is the same two steps wherever it is needed, and it is needed in most
 * test files here: copy a committed fixture out of `test/fixtures/`, which no test writes
 * to, and drop the manifest it carries, which is input for the loader rather than a
 * record of a previous run (`test/fixtures/README.md`). Inspecting one is the other half,
 * and `snapshot` in particular is how a test proves a run touched nothing, which is the
 * whole contract of `--check` and of the machine-level target (ADR-003).
 *
 * Deliberately no count of the callers. The one that stood here was wrong on the day it
 * was written and wrong again after it was corrected, because a number is the part of a
 * comment nothing keeps honest.
 *
 * Excluded from the build (`tsconfig.build.json`), so nothing here ships in `dist/`.
 */

/**
 * Copies a fixture into `scratch` under `name` and returns the copy's path.
 *
 * The fixture's committed `manifest.json` is removed, so the copy is a target this
 * tool has never compiled. A fixture without one is copied as it is.
 */
export function copyFixtureTarget(
  scratch: string,
  fixture: string,
  name: string,
): string {
  const target = join(scratch, name);
  cpSync(join(fixturesRoot, fixture), target, { recursive: true });
  rmSync(join(target, ...MANIFEST_PATH.split("/")), { force: true });
  return target;
}

/** A machine-level source and the scratch home its output goes to. */
export interface MachineFixture {
  /** The machine source, a directory of its own holding the fixture's authoring area. */
  readonly root: string;
  /** The scratch home every provider directory, and the manifest's, lies under. */
  readonly home: string;
  /**
   * The whole environment a run uses: the scratch home, and the source configured as the
   * main checkout so that a run may write there. Nothing is inherited from the shell
   * running the tests, where a `CLAUDE_CONFIG_DIR` or a `CODEX_HOME` would otherwise
   * reach the live directories.
   */
  readonly env: Environment;
  readonly locations: MachineLocations;
  readonly target: MachineTarget;
}

/** The directories an environment resolves to, for a test that builds its own. */
export function locationsFor(env: Environment): MachineLocations {
  // No account home: `env` is the whole of what the answer depends on.
  const locations = resolveMachineLocations(env, null);
  if ("problem" in locations) throw new Error(locations.problem);
  return locations;
}

/**
 * A machine target under `scratch`: a source copied from a fixture, and a home directory
 * beside it that every provider directory resolves into.
 *
 * The home directory is the point. Every destination of a machine target lies in a
 * provider directory, and those resolve under `HOME` unless a variable moves them, so a
 * test that did not give the run a home of its own would write into the machine's real
 * `~/.claude` or `~/.config/opencode`. With one, the whole mode runs inside `.tmp/`
 * (ADR-003). The source is a sibling of the home rather than inside it, as the machine
 * source is a repository outside every provider directory.
 */
export function copyMachineTarget(
  scratch: string,
  fixture: string,
  name: string,
): MachineFixture {
  const base = join(scratch, name);
  const home = join(base, "home");
  mkdirSync(home, { recursive: true });
  const root = copyFixtureTarget(base, fixture, "source");
  const env = { HOME: home, [MACHINE_ROOT_VARIABLE]: root };
  const locations = locationsFor(env);
  return { root, home, env, locations, target: machineTarget(root, locations) };
}

/**
 * Every file in a target, with its content and the exact time it was last written.
 *
 * For proving that a run touched nothing, which several test files need. Nanosecond
 * resolution, because two writes inside one test can land in the same millisecond and a
 * coarser clock would report a rewritten file as untouched.
 * Content and time together, so a run is caught whether it changed a file or only
 * rewrote one with what was already in it (FR-5).
 */
export function snapshot(root: string): Map<string, string> {
  return new Map(
    filesIn(root).map((path) => [
      path,
      `${statSync(join(root, ...path.split("/")), { bigint: true }).mtimeNs}:` +
        readFileSync(join(root, ...path.split("/")), "utf8"),
    ]),
  );
}

/** Every file in a target, as paths relative to it, sorted. */
export function filesIn(root: string): string[] {
  return readdirSync(root, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(root.length + 1))
    .sort();
}

/**
 * Whether the file at `relativePath` has the owner's execute bit, the one bit the tool
 * keeps of a mode (ADR-010).
 *
 * Masked here rather than through `isExecutableMode`, so a test of that rule does not
 * check the code against itself.
 */
export function isExecutableAt(root: string, relativePath: string): boolean {
  return (statSync(join(root, ...relativePath.split("/"))).mode & 0o100) !== 0;
}
