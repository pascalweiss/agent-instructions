import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { DEFAULT_RULE_NAME } from "../default-rule.ts";
import { AUTHORING_AREA } from "../fragments.ts";
import { initTarget, type InitResult } from "../init.ts";
import { absolute } from "../presence.ts";
import { repositoryTarget } from "../target.ts";
import { copyFixtureTarget } from "./targets.ts";

/**
 * Targets for the tests of onboarding, and the few steps every one of them takes.
 *
 * Onboarding is one command made of several modules (`src/init.ts`), and each module's
 * tests sit beside it, so the same starting points are needed in several test files.
 * They drive the modules through `init` the way a person does, since none of them writes
 * anything on its own.
 *
 * Excluded from the build (`tsconfig.build.json`), so nothing here ships in `dist/`.
 */

/** Where init puts the default rule (ADR-012), relative to the target root. */
export const DEFAULT_RULE_PATH = `${AUTHORING_AREA}/rules/${DEFAULT_RULE_NAME}.md`;

/**
 * Fresh repositories under `scratch`, each in a directory of its own.
 *
 * `legacyRepo` copies `legacy-repo`, a repository that predates this tool: a
 * hand-written `CLAUDE.md` and `.claude/rules/*.md`, and no authoring area. The fixture
 * itself is never written to. `bareRepo` is an empty directory, a repository with
 * nothing to migrate.
 */
export function onboardingTargets(scratch: string): {
  legacyRepo: () => string;
  bareRepo: () => string;
} {
  let next = 0;
  return {
    legacyRepo: () =>
      copyFixtureTarget(scratch, "legacy-repo", `target-${(next += 1)}`),
    bareRepo: () => {
      const target = join(scratch, `bare-${(next += 1)}`);
      mkdirSync(target, { recursive: true });
      return target;
    },
  };
}

/** Onboarding a repository, which is what all but the machine-level cases do. */
export function onboard(root: string): InitResult {
  return initTarget(repositoryTarget(root));
}

/** A file in a target, by its path relative to the target, written with `/`. */
export function read(target: string, path: string): string {
  return readFileSync(absolute(target, path), "utf8");
}
