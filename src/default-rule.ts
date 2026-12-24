import { fragmentName } from "./fragments.ts";
import {
  fragmentContent,
  rulesFragmentPath,
  sameRulesFile,
  type RuleFragment,
} from "./rule-migration.ts";

/**
 * The rule `init` writes into every repository it onboards, beside whatever it migrated
 * (ADR-012), and where it goes.
 *
 * Nothing in a compiled file says that it is compiled: ADR-007 keeps markers out of
 * generated files, because a marker could show up as literal clutter in what a model
 * reads. So an agent that finds `CLAUDE.md` wrong edits `CLAUDE.md`, and the next
 * compile silently undoes it. This rule is the preventive half of what `compile --check`
 * catches after the fact. It is ordinary authored content rather than a marker, says
 * something an agent can act on, and can be edited or removed like any other fragment.
 *
 * `core: true`, so it heads `CLAUDE.md` and `AGENTS.md`, which is where a person or an
 * agent about to edit one of them looks first, and so an agent handed only the entry files
 * still gets it.
 *
 * Repositories onboarded before it existed add the same file by hand. `docs/GUIDE.md` quotes
 * it for that purpose, and `src/default-rule.test.ts` holds the two copies together.
 */

/** The fragment's name, which is also its file name under `rules/`. */
export const DEFAULT_RULE_NAME = "agent-instructions";

/**
 * The rule's text, as agreed in AINST-46, worded in AINST-48 and reworded in AINST-51 so
 * that it names no environment an agent runs in: an agent that cannot run the tool leaves
 * instructions alone rather than changing a fragment and leaving its output stale.
 *
 * Written for a repository: it names `compile .`, tickets and merge requests, none of which
 * apply to the machine level, so a machine target is onboarded without it.
 */
export const DEFAULT_RULE_BODY =
  "The instructions for AI agents in this repository are written in `.agent-instructions/`\n" +
  "and compiled by `agent-instructions` into the files each provider reads (`CLAUDE.md`,\n" +
  "`AGENTS.md`, `.claude/`, `.agents/` and every other path listed in\n" +
  "`.agent-instructions/manifest.json`). A generated file is never edited directly, because\n" +
  "every provider must receive the same input: change the fragment and run\n" +
  "`agent-instructions compile .`. The fragment and its output belong in the same commit,\n" +
  "and `agent-instructions compile --check .` fails until they agree. An agent that cannot\n" +
  "run `agent-instructions` does not change instructions at all, and says in its ticket or\n" +
  "merge request that an instruction change is needed.\n";

/**
 * Where `init` puts the default rule, given the rule fragments it migrated: the fragment
 * to write, or the migrated one that already takes the rule's name.
 *
 * Decided by the fragments the run migrated rather than by the disk, because the
 * authoring area did not exist before it: the only fragment that can already hold the
 * name is one migrated from the repository's own `.claude/rules/`, and that one is the
 * repository's to keep. Compared without case, since on a case-insensitive filesystem the
 * two are one file (`sameRulesFile`). An empty source of that name became no fragment, so
 * the default takes its place.
 *
 * For a repository only; `src/onboarding-shape.ts` says which targets those are.
 */
export function placeDefaultRule(
  migratedRules: readonly string[],
): { fragment: RuleFragment } | { keptOutBy: string } {
  const keptOutBy = migratedRules.find((path) =>
    sameRulesFile(fragmentName(path), DEFAULT_RULE_NAME),
  );
  return keptOutBy !== undefined
    ? { keptOutBy }
    : {
        fragment: {
          path: rulesFragmentPath(DEFAULT_RULE_NAME),
          content: fragmentContent(true, DEFAULT_RULE_BODY),
        },
      };
}
