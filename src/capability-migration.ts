import { readdirSync } from "node:fs";
import { posix } from "node:path";

import { SKILL_FILE } from "./capability-compiler.ts";
import { AUTHORING_AREA } from "./fragments.ts";
import { MACHINE_CLAUDE_DIR } from "./global-locations.ts";
import { readHandWrittenFrontmatter, scalarText } from "./hand-written-frontmatter.ts";
import { filesBelow, presence, readUtf8 } from "./presence.ts";
import { displayPath, locate, type Target } from "./target.ts";

/**
 * Onboarding's second half: turning a target's hand-written skills, commands and
 * subagents into fragments (ADR-008, as amended in AINST-26).
 *
 * `src/rule-migration.ts` is the first half, for `CLAUDE.md` and the rules files, and
 * `src/init.ts` runs the sequence and owns every refusal about the target as a whole;
 * this module reads Claude Code's three capability directories and says, for each entry,
 * what fragment it becomes, or why it cannot. It writes nothing. Planning everything
 * first is what lets `init` keep its guarantee that a refused run leaves the target
 * exactly as it found it.
 *
 * Only Claude Code's directories are read, because they are where this tool
 * expects hand-written capabilities, and the first compile writes every other
 * provider's copy from the fragment. Anything a person placed in another provider's
 * directory by hand stays reported as unmigrated, as before.
 */

/**
 * Where each kind lives: in a repository's own `.claude/`, and for the machine in Claude
 * Code's directory, which output paths name the same way (ADR-003, `src/target.ts`).
 */
const SOURCE_DIRS: Readonly<Record<"skill" | "command" | "subagent", string>> = {
  skill: posix.join(MACHINE_CLAUDE_DIR, "skills"),
  command: posix.join(MACHINE_CLAUDE_DIR, "commands"),
  subagent: posix.join(MACHINE_CLAUDE_DIR, "agents"),
};

/** The fragment directory each kind is migrated into, one per kind (ADR-007). */
const FRAGMENT_DIRS = { skill: "skills", command: "commands", subagent: "subagents" };

const MARKDOWN = ".md";

/** The source directories this module reads, which `init` then counts as handled. */
export function capabilitySourceDirectories(): readonly string[] {
  return Object.values(SOURCE_DIRS);
}

/** One resource file to copy into a skill's resource directory (ADR-010). */
export interface ResourceCopy {
  /** The original, as an output path of the target (`locate`). */
  from: string;
  /** Where it goes in the authoring area, relative to the root. */
  to: string;
}

/** One hand-written skill, command or subagent, and the fragment it becomes. */
export interface CapabilityMigration {
  kind: "skill" | "command" | "subagent";
  name: string;
  /** The file the fragment is made from, as an output path of the target (`locate`). */
  source: string;
  /** The fragment, relative to the root. */
  fragmentPath: string;
  content: string;
  resources: readonly ResourceCopy[];
  /**
   * Set when the original declared no description and one was taken from its body
   * (`openingParagraph`), so a person can check it before the first compile hands it to
   * every provider.
   */
  derivedDescription?: string;
}

export interface CapabilityPlan {
  migrations: readonly CapabilityMigration[];
  /** Symlinked entries: installed from elsewhere, left where they are, not claimed. */
  external: readonly string[];
  /** Why an entry cannot be migrated as it is. Any at all refuses the whole run. */
  problems: readonly string[];
}

function entriesOf(absoluteDir: string): string[] {
  try {
    return readdirSync(absoluteDir).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

/**
 * The first paragraph of a body that is not a heading, as one line.
 *
 * Close to what Claude Code shows for a skill or command that declares no description
 * (`docs/PROVIDERS.md`, "Claude Code: skills"), and different from it on purpose in two
 * cases ADR-008 records. A heading is skipped,
 * because a title repeats the name rather than saying when to use the thing, and every
 * other provider chooses a skill by this text alone; and a paragraph spanning several
 * lines is taken whole rather than cut at its first line break. A rule line or an empty
 * body gives nothing.
 */
function openingParagraph(body: string): string | undefined {
  const paragraphs = body.split(/\n\s*\n/);
  for (const paragraph of paragraphs) {
    const lines = paragraph
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "" && !line.startsWith("#") && !/^-{3,}$/.test(line));
    if (lines.length > 0) return lines.join(" ");
  }
  return undefined;
}

/**
 * A description as the fragment parser reads it back (`src/frontmatter.ts`): plain where
 * that is unambiguous, otherwise wrapped in whichever quote it does not contain.
 */
function descriptionLine(description: string): string | undefined {
  const needsQuotes = /^["']/.test(description) || /^[>|][-+]?$/.test(description);
  if (!needsQuotes) return `description: ${description}`;
  if (!description.includes('"')) return `description: "${description}"`;
  if (!description.includes("'")) return `description: '${description}'`;
  return undefined;
}

/** Every file below a skill directory except `SKILL.md`, or the symlink that stops it. */
function skillResources(
  target: Target,
  skillDir: string,
): { files: string[] } | { symlink: string } {
  const walked = filesBelow(locate(target, skillDir));
  if ("symlink" in walked) return { symlink: posix.join(skillDir, walked.symlink) };
  return { files: walked.files.filter((file) => file !== SKILL_FILE) };
}

/**
 * Plans the migration of every hand-written skill, command and subagent of the target.
 *
 * Each becomes a fragment named after its directory or file: `description` becomes the
 * fragment's field, every other frontmatter key goes verbatim into a `claude:` block
 * (ADR-009), since it came from Claude Code's own directory and was written for Claude
 * Code, and a skill's other files go into its resource directory (ADR-010). A `name`
 * that disagrees with the directory or file name is refused, since the fragment's name
 * is its file's base name (ADR-005).
 *
 * A symlinked entry is external: somebody installed another repository's skill there on
 * purpose, and it stays with its source (ADR-008, as amended in AINST-26).
 */
export function planCapabilityMigration(target: Target): CapabilityPlan {
  const dirs = SOURCE_DIRS;
  // Problems name the file as a person finds it, which for the machine is in Claude
  // Code's directory rather than at the output path this module works with.
  const shown = (path: string) => displayPath(target, path);
  const migrations: CapabilityMigration[] = [];
  const external: string[] = [];
  const problems: string[] = [];

  const candidates: { kind: CapabilityMigration["kind"]; name: string; entry: string }[] =
    [];
  for (const kind of ["skill", "command", "subagent"] as const) {
    for (const name of entriesOf(locate(target, dirs[kind]))) {
      if (name.startsWith(".")) continue;
      const entry = posix.join(dirs[kind], name);
      const found = presence(locate(target, entry));
      if (found === "symlink") {
        external.push(entry);
        continue;
      }
      if (kind === "skill") {
        if (found !== "directory") continue;
        candidates.push({ kind, name, entry });
      } else {
        if (found !== "file" || !name.endsWith(MARKDOWN) || name === MARKDOWN) continue;
        candidates.push({ kind, name: name.slice(0, -MARKDOWN.length), entry });
      }
    }
  }

  const skillNames = new Set(
    candidates.filter((candidate) => candidate.kind === "skill").map((c) => c.name),
  );

  for (const { kind, name, entry } of candidates) {
    const source = kind === "skill" ? posix.join(entry, SKILL_FILE) : entry;
    if (presence(locate(target, source)) !== "file") {
      problems.push(`${shown(entry)} is a skill directory with no ${SKILL_FILE} in it`);
      continue;
    }
    const text = readUtf8(locate(target, source));
    if (text === undefined) {
      problems.push(`${shown(source)} is not valid UTF-8`);
      continue;
    }

    const read = readHandWrittenFrontmatter(text);
    if ("problem" in read) {
      problems.push(`${shown(source)}, line ${read.problem.line}: ${read.problem.message}`);
      continue;
    }
    const { entries, body } = read;

    const nameEntry = entries.find((found) => found.key === "name");
    if (nameEntry !== undefined) {
      const declared = scalarText(nameEntry);
      if (declared !== name) {
        problems.push(
          `${shown(source)} declares name "${declared}", and its ${kind === "skill" ? "directory" : "file"} ` +
            `is named "${name}". A fragment's name is its file's base name (ADR-005), so ` +
            "make the two agree first.",
        );
        continue;
      }
    }

    // As one line, since the fragment format's description is one line (ADR-005).
    const descriptionEntry = entries.find((found) => found.key === "description");
    let description =
      descriptionEntry === undefined ? undefined : scalarText(descriptionEntry);
    let derivedDescription: string | undefined;
    const needsDescription =
      kind !== "command" || !skillNames.has(name);
    if ((description === undefined || description === "") && needsDescription) {
      derivedDescription = openingParagraph(body);
      description = derivedDescription;
      if (description === undefined) {
        problems.push(
          `${shown(source)} has no description and no paragraph to take one from, and a ${kind} ` +
            "needs one for every provider to find it. Add a description first.",
        );
        continue;
      }
    }

    if (body.trim() === "") {
      problems.push(`${shown(source)} has no body below its frontmatter, so it would say nothing`);
      continue;
    }

    const lines = ["---", `kind: ${kind}`];
    if (description !== undefined && description !== "") {
      const line = descriptionLine(description);
      if (line === undefined) {
        problems.push(
          `${shown(source)}'s description opens with a quote and contains both kinds, which a ` +
            "one-line description cannot hold. Reword it first.",
        );
        continue;
      }
      lines.push(line);
    }
    const passed = entries.filter(
      (found) => found.key !== "name" && found.key !== "description",
    );
    if (passed.length > 0) {
      lines.push("claude:");
      for (const found of passed) {
        for (const line of found.text.split("\n")) {
          lines.push(line === "" ? "" : `  ${line}`);
        }
      }
    }
    lines.push("---", "");

    let resources: ResourceCopy[] = [];
    if (kind === "skill") {
      const found = skillResources(target, entry);
      if ("symlink" in found) {
        problems.push(`${shown(found.symlink)} is a symlink inside a skill, which is refused`);
        continue;
      }
      resources = found.files.map((file) => ({
        from: posix.join(entry, file),
        to: posix.join(AUTHORING_AREA, FRAGMENT_DIRS.skill, name, file),
      }));
    }

    migrations.push({
      kind,
      name,
      source,
      fragmentPath: posix.join(AUTHORING_AREA, FRAGMENT_DIRS[kind], `${name}${MARKDOWN}`),
      content: `${lines.join("\n")}${body.replace(/^\n+/, "")}`,
      resources,
      ...(derivedDescription === undefined ? {} : { derivedDescription }),
    });
  }

  return { migrations, external, problems };
}
