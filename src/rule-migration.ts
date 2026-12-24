import { readdirSync } from "node:fs";
import { posix } from "node:path";

import {
  AUTHORING_AREA,
  foldedName,
  FRAGMENT_EXTENSION,
  fragmentName,
} from "./fragments.ts";
import type { OnboardingShape } from "./onboarding-shape.ts";
import { presence, readUtf8 } from "./presence.ts";
import { AGENTS_FILE } from "./rule-compiler.ts";
import { displayPath, locate, type Target } from "./target.ts";

/**
 * Onboarding's first half: turning a target's `CLAUDE.md` and its rules files into rule
 * fragments (ADR-008).
 *
 * `src/init.ts` runs the sequence and owns every refusal about the target as a whole;
 * this module says which files are migrated, what fragment each becomes, and why one
 * cannot be. It writes nothing and throws no refusal of its own: each check hands its
 * message back, so `init` keeps its guarantee that a refused run leaves the target
 * exactly as it found it, and decides where these refusals fall among its own.
 * `src/capability-migration.ts` is the second half, for skills, commands and subagents.
 *
 * Which entry file and which directory the rules files come from is the target's scope's
 * decision (`src/onboarding-shape.ts`): a repository's own, or those in Claude Code's
 * directory for the machine. Everything after that is the same for both scopes.
 */

/** Where the migrated fragments go, per ADR-007's one-directory-per-kind convention. */
export const RULE_FRAGMENT_DIR = posix.join(AUTHORING_AREA, "rules");

/**
 * The name of the fragment `CLAUDE.md`'s own content becomes.
 *
 * It carries `core: true`, so it produces no rules file of its own and the name reaches
 * nothing but the loader's collision check. A `.claude/rules/core.md` would collide with
 * it, which is refused rather than worked around.
 */
const ENTRY_FRAGMENT_NAME = "core";

/** The files migrated into rule fragments, and what each of them says. */
export interface RuleSources {
  /** The entry file of the target's shape, whose content becomes the core fragment. */
  readonly entryFile: string;
  /**
   * Output paths of the target: the entry file first when there is one, then the rules
   * files, sorted. Every one of them is claimed in the manifest, an empty one included.
   */
  readonly paths: readonly string[];
  /** Each path's text, decoded. */
  readonly contents: ReadonlyMap<string, string>;
}

/**
 * The `*.md` files Claude Code actually loads from `rulesDir`, as output paths of the
 * target. That is `.claude/rules/` in a repository and in Claude Code's own directory, which
 * name it the same way (ADR-003).
 *
 * Sorted, and top level only: the tool produces no nested rules file either, so walking
 * deeper would migrate content the next `compile` could not put back. A dot-file is
 * skipped because `*.md` does not match one, and a name that is nothing but the
 * extension would leave no fragment name at all (`src/fragments.ts` refuses that).
 */
function collectRulesFiles(target: Target, rulesDir: string): string[] {
  let entries;
  try {
    entries = readdirSync(locate(target, rulesDir), {
      withFileTypes: true,
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }

  return entries
    .filter(
      (entry) =>
        !entry.isDirectory() &&
        entry.name.endsWith(FRAGMENT_EXTENSION) &&
        entry.name.length > FRAGMENT_EXTENSION.length &&
        !entry.name.startsWith("."),
    )
    .map((entry) => posix.join(rulesDir, entry.name))
    .sort();
}

/**
 * Whether two fragment names land on one file in `rules/` on some filesystem.
 *
 * Every rules fragment onboarding writes goes into that one directory, and on a
 * case-insensitive filesystem `CORE.md` and `core.md` are the same file there, so a second
 * write would silently replace the first. Compared the same way on both kinds of
 * filesystem, so the answer does not depend on where the repository is checked out.
 */
export function sameRulesFile(a: string, b: string): boolean {
  return foldedName(a) === foldedName(b);
}

export function rulesFragmentPath(name: string): string {
  return posix.join(RULE_FRAGMENT_DIR, `${name}${FRAGMENT_EXTENSION}`);
}

/**
 * Wraps an original file's content in the frontmatter that makes it a fragment.
 *
 * `kind` and `core` are both written out even where they match a default, because the
 * fragments onboarding produces are the first ones their author ever opens, and a
 * migration that states its own classification is one they can correct.
 *
 * The body is verbatim. A source that itself opens with `---` survives it: the parser
 * closes the frontmatter block on the first delimiter after the opening line, so the
 * original's own block stays part of the body and reaches the compiled file unchanged
 * (`src/frontmatter.ts`).
 */
export function fragmentContent(core: boolean, body: string): string {
  return `---\nkind: rule\ncore: ${core}\n---\n\n${body}`;
}

/**
 * Finds and reads every file to migrate, or says why they cannot be migrated.
 *
 * None of the sources has to exist: the entry file is optional, and a target with neither
 * it nor a rules directory has nothing migrated. All of them are read before anything is
 * written, so every later refusal still finds the target untouched. There are a handful
 * of small files, so holding them costs nothing.
 *
 * Three refusals, in this order: a source that is a symlink, a rules file taking the
 * entry fragment's name, and a source that is not valid UTF-8.
 */
export function readRuleSources(
  target: Target,
  shape: OnboardingShape,
): RuleSources | { refusal: string } {
  const targetRoot = target.root;
  const { entryFile } = shape;
  const paths = [
    ...(presence(locate(target, entryFile)) === "absent" ? [] : [entryFile]),
    ...collectRulesFiles(target, shape.rulesDir),
  ];

  const symlinked = paths.filter(
    (path) => presence(locate(target, path)) === "symlink",
  );
  if (symlinked.length > 0) {
    return {
      refusal:
        `refusing to onboard ${targetRoot}: ${symlinked.length} of the file(s) to ` +
        "migrate are symlinks, so migrating them would take the content of a file " +
        `this message does not name:\n${symlinked.map((path) => `  ${displayPath(target, path)}`).join("\n")}\n` +
        "Replace each with a real file, or remove it, and run init again.",
    };
  }

  // Compared without case (`sameRulesFile`), the way the loader compares fragment names:
  // on a case-insensitive filesystem the second write would replace the entry file's
  // whole content before any loader saw the pair, with nothing reporting it. Refused
  // rather than renamed, since the name is the author's to choose.
  const collisions = paths.filter(
    (path) =>
      path !== entryFile &&
      sameRulesFile(fragmentName(path), ENTRY_FRAGMENT_NAME),
  );
  if (collisions.length > 0) {
    return {
      refusal:
        `refusing to onboard ${targetRoot}: ` +
        `${collisions.map((path) => displayPath(target, path)).join(", ")} compiles under ` +
        `the name "${ENTRY_FRAGMENT_NAME}", give or take case, which is the name ` +
        `${displayPath(target, entryFile)}'s own content takes. Rename it and run init again.`,
    };
  }

  const contents = new Map<string, string>();
  for (const path of paths) {
    const text = readUtf8(locate(target, path));
    if (text === undefined) {
      return {
        refusal:
          `refusing to onboard: ${displayPath(target, path)} is not valid UTF-8, so migrating it would ` +
          "replace every byte this tool cannot decode and the fragment would not hold " +
          "what the file says. Convert it to UTF-8 and run init again.",
      };
    }
    contents.set(path, text);
  }
  return { entryFile, paths, contents };
}

/**
 * Whether a rules file opens with a frontmatter block declaring `paths`.
 *
 * Claude Code loads a `.claude/rules/*.md` file with `paths:` frontmatter only for
 * matching files (`docs/PROVIDERS.md`, "Claude Code: rules directory"), a mechanism no
 * other provider here has and the fragment format has no field for. Migrating one would
 * keep Claude's behaviour and silently make the rule unconditional everywhere else, so
 * it is refused instead.
 *
 * Deliberately not `parseFragmentFile`: this block is Claude's own frontmatter, not
 * this tool's, and running it through a parser that rejects every key it does not know
 * would report the wrong problem.
 */
function carriesPathsFrontmatter(content: string): boolean {
  const lines = content.split("\n");
  if (lines[0]?.trim() !== "---") return false;

  const closing = lines.findIndex(
    (line, index) => index > 0 && line.trim() === "---",
  );
  if (closing === -1) return false;

  return lines
    .slice(1, closing)
    .some((line) => /^\s*paths\s*:/.test(line));
}

/** The refusal for rules files scoped with `paths:` frontmatter, if any carries it. */
export function scopedRulesRefusal(
  target: Target,
  rulesDir: string,
  sources: RuleSources,
): string | undefined {
  const scoped = sources.paths.filter(
    (path) =>
      path !== sources.entryFile &&
      carriesPathsFrontmatter(sources.contents.get(path) ?? ""),
  );
  if (scoped.length === 0) return undefined;
  return (
    `refusing to onboard ${target.root}: ${scoped.length} rules file(s) carry ` +
    "paths: frontmatter, which scopes them to matching files in Claude Code and " +
    `has no equivalent in a fragment:\n${scoped.map((path) => `  ${displayPath(target, path)}`).join("\n")}\n` +
    `Migrating one would leave Claude Code's behaviour intact and make the rule ` +
    `unconditional in ${AGENTS_FILE} for every other provider, so remove the ` +
    `scoping, or move the file out of ${displayPath(target, rulesDir)}/, and run init again.`
  );
}

/** One rule fragment to write, relative to the target root. */
export interface RuleFragment {
  readonly path: string;
  readonly content: string;
}

/**
 * The fragment each source becomes: the entry file the core fragment, each rules file one
 * named after it, both carrying the original verbatim.
 *
 * An empty file has no content to carry across, and a fragment with no body is one the
 * loader refuses, which would leave an area that cannot be compiled at all. So it
 * becomes no fragment and is listed in `empty` instead. It is still claimed in the
 * manifest, which the entry file makes unavoidable: compile always produces `CLAUDE.md`,
 * so an unclaimed empty one would refuse the whole first run. The consequence for a
 * rules file is that the first compile removes it, which `init` returns as `empty` and
 * the CLI reports (`src/cli.ts`) rather than leaving to that diff.
 */
export function planRuleFragments(sources: RuleSources): {
  fragments: readonly RuleFragment[];
  empty: readonly string[];
} {
  const fragments: RuleFragment[] = [];
  const empty: string[] = [];
  for (const source of sources.paths) {
    const body = sources.contents.get(source) ?? "";
    if (body.trim() === "") {
      empty.push(source);
      continue;
    }

    const core = source === sources.entryFile;
    const name = core ? ENTRY_FRAGMENT_NAME : fragmentName(source);
    fragments.push({ path: rulesFragmentPath(name), content: fragmentContent(core, body) });
  }
  return { fragments, empty };
}

/**
 * Whether a line is nothing but a Claude Code `@path` import.
 *
 * Only Claude Code expands one; every other CLI reads the literal string
 * (`docs/PROVIDERS.md`, "Claude Code: entry file"), so the line reaches `AGENTS.md` as
 * text pointing nowhere and the file behind it reaches those three providers not at all.
 * Migrated rather than refused, unlike `paths:` frontmatter, because nothing is lost by
 * it: those providers had no `AGENTS.md` to read before onboarding either, and a
 * dangling reference is inert where a rule that lost its scope can actively mislead.
 * Reported, so it is not first discovered in the compiled output (ADR-008).
 */
function isImportLine(line: string): boolean {
  return /^@[^\s]+$/.test(line.trim());
}

/** Every source holding a Claude Code `@path` import, with the lines found. */
export function importsIn(
  sources: RuleSources,
): { sourcePath: string; lines: readonly string[] }[] {
  return sources.paths
    .map((source) => ({
      sourcePath: source,
      lines: (sources.contents.get(source) ?? "").split("\n").map((line) => line.trim())
        .filter(isImportLine),
    }))
    .filter((found) => found.lines.length > 0);
}
