import { readFileSync } from "node:fs";
import { posix } from "node:path";

import { MACHINE_GEMINI_CONFIG_DIR, MACHINE_GEMINI_DIR } from "./global-locations.ts";
import { presence } from "./presence.ts";
import {
  AGENTS_FILE,
  CLAUDE_ENTRY_FILE,
  CLAUDE_RULES_DIR,
  MACHINE_CLAUDE_ENTRY_FILE,
  MACHINE_GLOBAL_RULES_FILES,
  MACHINE_RULES_DIR,
} from "./rule-compiler.ts";
import { displayPath, locate, type Target } from "./target.ts";

/**
 * What a target's scope decides about onboarding it, and how the entry files that scope
 * names beside `CLAUDE.md` are judged (ADR-003, ADR-008).
 *
 * Onboarding reads hand-written files, and a repository and the machine keep theirs in
 * different places: a repository holds them in its own root and may hold a second entry
 * file there, while the machine's are in Claude Code's directory, and its competing files
 * are the global entry files of the other providers, in theirs. Every path here is an
 * output path of the target, which `locate` turns into a file (`src/target.ts`). Everything that differs between the two is stated here, so
 * `src/init.ts` runs one sequence for both. A new entry file a provider turns out to read
 * is a change to this module and to nothing else.
 *
 * Writes nothing and throws no refusal of its own: `init` owns every refusal, and this
 * module hands it the message.
 */

/** Antigravity's second entry file, which the repository mapping never produces. */
const GEMINI_FILE = "GEMINI.md";

/**
 * Claude Code's other entry-file location (`docs/PROVIDERS.md`, "Claude Code: entry
 * file").
 */
const NESTED_CLAUDE_ENTRY = ".claude/CLAUDE.md";

/**
 * Every entry file that is not the root `CLAUDE.md`.
 *
 * `init` refuses when it finds any of these, because each is a second entry file whose
 * content may duplicate, extend, or have drifted from `CLAUDE.md`'s, and nothing here
 * can tell which. `AGENTS.md` additionally loses content, since the first `compile`
 * regenerates its whole body; the other two are never overwritten and instead keep
 * feeding a provider content this tool does not manage. Different damage, same cause,
 * so one rule covers all three (ADR-008, as amended for AINST-7).
 */
export const COMPETING_ENTRY_FILES = [
  AGENTS_FILE,
  GEMINI_FILE,
  NESTED_CLAUDE_ENTRY,
] as const;

/**
 * Antigravity's further global entry files, which the machine mapping never writes.
 *
 * Antigravity reads each of these beside `~/.gemini/GEMINI.md` (`docs/PROVIDERS.md`,
 * "Antigravity: machine-level paths"). The mapping writes the one file and not all four,
 * which would load every rule four times over. What one of these holds still reaches
 * Antigravity beside the compiled rules, managed by nobody, which is the cause the
 * repository case refuses `GEMINI.md` and `.claude/CLAUDE.md` for. So a machine target
 * refuses each while it holds anything and leaves an empty one where it is: it
 * contributes nothing, and claiming it would only have the first compile prune it, since
 * nothing produces it (ADR-003).
 */
export const UNWRITTEN_MACHINE_ENTRY_FILES = [
  posix.join(MACHINE_GEMINI_DIR, "AGENTS.md"),
  posix.join(MACHINE_GEMINI_CONFIG_DIR, "GEMINI.md"),
  posix.join(MACHINE_GEMINI_CONFIG_DIR, "AGENTS.md"),
] as const;

/**
 * What a target's scope decides about onboarding it, and nothing else.
 *
 * Six fields rather than a second command, which is ADR-003's decision applied to the one
 * part of the tool that reads hand-written files: the machine is onboarded by the
 * ordinary command with its six coordinates changed.
 */
export interface OnboardingShape {
  /** Claude Code's entry file, whose content becomes the core fragment. */
  readonly entryFile: string;
  /** Where the rules files to migrate live. */
  readonly rulesDir: string;
  /**
   * Entry files refused rather than classified.
   *
   * For a repository, any of them existing at all is a refusal (ADR-008). For a
   * machine target these are the global rules files of OpenCode, Antigravity and Codex,
   * and there an empty one is claimed instead, since a file holding nothing loses nothing
   * when the first compile fills it.
   */
  readonly competing: readonly string[];
  /** Whether a competing file that holds nothing is claimed instead of refused. */
  readonly claimsEmptyCompeting: boolean;
  /**
   * Entry files a provider reads that this target never writes:
   * refused like a competing file while they hold anything, left alone while they hold
   * nothing, and never claimed. Empty for a repository, whose `competing` already names
   * every entry file it refuses.
   */
  readonly unwritten: readonly string[];
  /**
   * Whether the default rule is written (ADR-012). Not for the machine: the rule's text
   * names `compile .`, tickets and merge requests, none of which describe it.
   */
  readonly writesDefaultRule: boolean;
}

export function onboardingShape(target: Target): OnboardingShape {
  return target.scope === "machine"
    ? {
        entryFile: MACHINE_CLAUDE_ENTRY_FILE,
        rulesDir: MACHINE_RULES_DIR,
        competing: MACHINE_GLOBAL_RULES_FILES,
        claimsEmptyCompeting: true,
        unwritten: UNWRITTEN_MACHINE_ENTRY_FILES,
        writesDefaultRule: false,
      }
    : {
        entryFile: CLAUDE_ENTRY_FILE,
        rulesDir: CLAUDE_RULES_DIR,
        competing: COMPETING_ENTRY_FILES,
        claimsEmptyCompeting: false,
        unwritten: [],
        writesDefaultRule: true,
      };
}

/**
 * Whether a path holds a plain file with nothing but whitespace in it.
 *
 * Only a plain file qualifies. A symlink or a directory at one of the destinations, or
 * at one of the entry files no compile writes, stays a refusal, both because a link's
 * real location is a file no message would name, and because `readFileSync` on a
 * directory would surface as a bare fs error naming neither the command nor what to do
 * about it.
 *
 * The bytes are compared rather than decoded. This runs on a file nothing is migrated
 * from, so its encoding is irrelevant. For a destination the question is only whether
 * the first compile would overwrite anything by filling it (FR-6); for an entry file no
 * compile writes, whether it feeds its provider anything at all.
 */
function holdsNothing(target: Target, path: string): boolean {
  const absolutePath = locate(target, path);
  if (presence(absolutePath) !== "file") return false;
  // The UTF-8 byte order mark is stripped before the trim. Read as latin1 it is three
  // ordinary characters, so a file holding nothing but a BOM, which every editor shows
  // as empty, would otherwise be refused as one holding content nobody can find.
  const text = readFileSync(absolutePath).toString("latin1");
  return text.replace(/^ï»¿/, "").trim() === "";
}

/**
 * Which of the shape's entry files are there, sorted into the ones the manifest claims
 * and the ones that refuse the run.
 *
 * A machine target's competing files are the global rules files of the other three
 * providers, and an empty one there is claimed rather than refused, since the first compile fills it and
 * nothing is lost. Antigravity's further entry files are refused the same way, but an
 * empty one is left alone rather than claimed, since no compile writes it. A repository
 * claims nothing: every entry file of its shape that exists at all refuses the run.
 */
export function judgeEntryFiles(
  target: Target,
  shape: OnboardingShape,
): { claimed: readonly string[]; competing: readonly string[] } {
  const present = [...shape.competing, ...shape.unwritten].filter(
    (path) => presence(locate(target, path)) !== "absent",
  );
  const claimed = shape.claimsEmptyCompeting
    ? present.filter(
        (path) => shape.competing.includes(path) && holdsNothing(target, path),
      )
    : [];
  const passedOver = present.filter(
    (path) => shape.unwritten.includes(path) && holdsNothing(target, path),
  );
  const competing = present.filter(
    (path) => !claimed.includes(path) && !passedOver.includes(path),
  );
  return { claimed, competing };
}

/**
 * Why this global file is refused, as a phrase the refusal can list beside
 * its path.
 *
 * Only ever "holds content" before this: a directory or a symlink at one of the
 * destinations, or at one of the entry files no compile writes, is refused too, and
 * telling somebody to fold its content into a fragment is advice they cannot follow. A
 * symlinked `~/.gemini/GEMINI.md` is the realistic one, since that is how a dotfiles
 * manager keeps such a file.
 */
function refusalReason(target: Target, path: string): string {
  const found = presence(locate(target, path));
  if (found === "file") return "holds content";
  if (found === "symlink") return "is a symlink";
  if (found === "directory") return "is a directory";
  return "is not a plain file";
}

/**
 * The refusal for entry files this command will not classify on the user's behalf.
 *
 * Split by reason rather than written once, because the advice differs. A file holding
 * content raises a question only a person can answer, so it gets the sentence about the
 * judgement and the offer to fold it into a fragment. A directory or a symlink raises no
 * such question: there is nothing to fold, and the only way forward is to remove it. A
 * machine target can hit either, since its competing files are other providers' global
 * entry files and those are whatever the machine happens to have there; a repository's
 * are always plain files by the time anything looks at them, so its wording is unchanged
 * from what AINST-7 shipped.
 */
export function competingRefusal(
  target: Target,
  shape: OnboardingShape,
  competing: readonly string[],
): string {
  const targetRoot = target.root;
  const named = (path: string) => `  ${displayPath(target, path)}`;
  if (shape.claimsEmptyCompeting !== true) {
    return (
      `refusing to onboard ${targetRoot}: it holds ${competing.length} entry ` +
      `file(s) besides ${CLAUDE_ENTRY_FILE}, and what each of them says that ` +
      `${CLAUDE_ENTRY_FILE} does not is a judgement this command will not make ` +
      `for you:\n${competing.map(named).join("\n")}\n` +
      `Fold what is worth keeping into ${CLAUDE_ENTRY_FILE} or a ` +
      `${shape.rulesDir}/ file, remove each one, and run init again (ADR-008).`
    );
  }

  const holding = competing.filter(
    (path) => refusalReason(target, path) === "holds content",
  );
  const other = competing.filter((path) => !holding.includes(path));
  const parts = [
    // Not "destinations it writes": Antigravity's further entry files are refused here
    // too, and no compile writes those (`UNWRITTEN_MACHINE_ENTRY_FILES`).
    `refusing to onboard ${targetRoot}: ${competing.length} global instruction ` +
      "file(s) hold something this tool does not manage.",
  ];
  if (holding.length > 0) {
    parts.push(
      `${holding.length} hold(s) content, and what it says that ` +
        `${displayPath(target, shape.entryFile)} does not is a judgement this command ` +
        `will not make for you:\n${holding.map(named).join("\n")}\n` +
        `Fold what is worth keeping into ${displayPath(target, shape.entryFile)} or a ` +
        `${displayPath(target, shape.rulesDir)}/ file, then remove the file.`,
    );
  }
  if (other.length > 0) {
    parts.push(
      `${other.length} ${other.length === 1 ? "is" : "are"} not a plain file, so ` +
        "there is nothing to carry across and this tool will not replace " +
        `${other.length === 1 ? "it" : "them"}:\n` +
        `${other.map((path) => `${named(path)} (${refusalReason(target, path)})`).join("\n")}\n` +
        `Remove ${other.length === 1 ? "it" : "each one"}.`,
    );
  }
  parts.push("Then run init again (ADR-008).");
  return parts.join("\n");
}
