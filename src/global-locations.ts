import { posix } from "node:path";

/*
 * Every directory the machine-level mapping writes into, each named once here, and every
 * path below one of them derived from it (ADR-003).
 *
 * Its own module rather than a home in either compiler: the Rule Compiler and the
 * Skill/Subagent/Command Compiler both name paths under the same directories, and one
 * importing the other is the coupling `src/rendering.ts` was extracted to avoid, a module
 * that knows no path by design.
 *
 * **A machine-level path is written relative to a home directory**, `.codex/AGENTS.md`
 * rather than `~/.codex/AGENTS.md` or an absolute path, and its first segments name the
 * provider directory it lies in. That prefix is also the directory's default location,
 * and it is all the compilers and the manifest ever see: where the directory really is on
 * this machine is resolved per run from the variables below (`src/machine-locations.ts`),
 * so moving one is a matter of the environment and changes no path a compiler names.
 *
 * A directory here is never itself a destination. Each one also holds the provider's own
 * configuration, and the prefixes this tool may write under stop one level below it
 * (`externalOutputAreas`, `src/target.ts`).
 */

/** Claude Code's directory, `~/.claude/` by default. */
export const MACHINE_CLAUDE_DIR = ".claude";

/**
 * Codex's home directory, `~/.codex/` by default.
 *
 * Its global `AGENTS.md` (`src/rule-compiler.ts`) and its personal subagents directory
 * (`src/capability-compiler.ts`) sit under it, beside its configuration and its
 * credentials.
 */
export const MACHINE_CODEX_DIR = ".codex";

/** Antigravity's directory, `~/.gemini/` by default, which holds one of its entry files. */
export const MACHINE_GEMINI_DIR = ".gemini";

/**
 * Antigravity's global customization directory, `~/.gemini/config/`.
 *
 * Its rules directory (`src/rule-compiler.ts`), its skills and subagents directories
 * (`src/capability-compiler.ts`) and two of the global entry files onboarding refuses
 * (`src/onboarding-shape.ts`) all sit under it (`docs/PROVIDERS.md`, "Antigravity:
 * machine-level paths"). AINST-53 moved the skills and subagents here from
 * `~/.gemini/antigravity-cli/` after agy had moved its own, so a second move is one edit
 * here rather than five across three files.
 */
export const MACHINE_GEMINI_CONFIG_DIR = posix.join(MACHINE_GEMINI_DIR, "config");

/**
 * OpenCode's global configuration directory, `~/.config/opencode/` by default.
 *
 * Its global `AGENTS.md` (`src/rule-compiler.ts`) and its subagents and commands
 * directories (`src/capability-compiler.ts`) sit under it, beside its own configuration.
 */
export const MACHINE_OPENCODE_CONFIG_DIR = ".config/opencode";

/**
 * The directory several providers share, `~/.agents/` by default; this tool writes only
 * its `skills/` (`src/capability-compiler.ts`).
 */
export const MACHINE_AGENTS_DIR = ".agents";

/**
 * A variable a CLI reads its own directory from, which the tool then reads too.
 *
 * `below` is the subdirectory of the variable's value the directory is, for a variable
 * that names a parent shared with other programs, as `XDG_CONFIG_HOME` does.
 */
export interface HonouredVariable {
  readonly variable: string;
  readonly below?: string;
}

/** One directory a machine-level run writes into, and how its location is found. */
export interface DirectorySpec {
  /**
   * Where the directory is by default, relative to the home directory. For a provider
   * directory this is also the prefix every path in it is written under.
   */
  readonly defaultPath: string;
  /** This tool's own variable for it, which wins over everything else. */
  readonly variable: string;
  /** What it is, for a message. */
  readonly description: string;
  /**
   * The CLI's own variables for the same directory, in the order the CLI itself prefers
   * them, so that one setting moves the directory for the CLI and for this tool at once.
   * Only variables a run has shown the CLI to honour for the whole directory are listed
   * (`docs/PROVIDERS.md`, "Machine-level paths: convergence").
   */
  readonly honours: readonly HonouredVariable[];
}

/**
 * The five provider directories, in a stable order every report and manifest follows.
 *
 * Antigravity's variable is named after the provider rather than after `.gemini`, the
 * directory it keeps from the retired Gemini CLI; the others' names say both.
 */
export const PROVIDER_DIRECTORIES: readonly DirectorySpec[] = [
  {
    defaultPath: MACHINE_CLAUDE_DIR,
    variable: "AGENT_INSTRUCTIONS_CLAUDE_DIR",
    description: "Claude Code's directory",
    honours: [{ variable: "CLAUDE_CONFIG_DIR" }],
  },
  {
    defaultPath: MACHINE_CODEX_DIR,
    variable: "AGENT_INSTRUCTIONS_CODEX_DIR",
    description: "Codex's directory",
    honours: [{ variable: "CODEX_HOME" }],
  },
  {
    defaultPath: MACHINE_GEMINI_DIR,
    variable: "AGENT_INSTRUCTIONS_ANTIGRAVITY_DIR",
    description: "Antigravity's directory",
    honours: [],
  },
  {
    defaultPath: MACHINE_OPENCODE_CONFIG_DIR,
    variable: "AGENT_INSTRUCTIONS_OPENCODE_DIR",
    description: "OpenCode's directory",
    honours: [
      { variable: "OPENCODE_CONFIG_DIR" },
      { variable: "XDG_CONFIG_HOME", below: "opencode" },
    ],
  },
  {
    defaultPath: MACHINE_AGENTS_DIR,
    variable: "AGENT_INSTRUCTIONS_AGENTS_DIR",
    description: "the shared skills directory",
    honours: [],
  },
];

/**
 * The directory the machine manifest lives in (ADR-007, as amended in AINST-57).
 *
 * Per machine and outside the machine source, because the files it lists are per
 * machine: a manifest that travelled with every pull of the source would describe
 * another machine's output. Under the XDG state directory, which is where a program keeps
 * what it has to remember between runs and nobody edits, and with a variable of its own
 * so that a run aimed at a scratch home can keep its manifest there as well.
 */
export const STATE_DIRECTORY: DirectorySpec = {
  defaultPath: ".local/state/agent-instructions",
  variable: "AGENT_INSTRUCTIONS_STATE_DIR",
  description: "the machine manifest's directory",
  honours: [{ variable: "XDG_STATE_HOME", below: "agent-instructions" }],
};

/** The machine manifest's file name inside `STATE_DIRECTORY`. */
export const MACHINE_MANIFEST_FILE = "machine-manifest.json";

/**
 * The variable naming the machine source's main checkout, the one root allowed to write
 * the live directories (ADR-003). It has no default, deliberately: a live compile from a
 * root nobody named is the mistake this guards against.
 */
export const MACHINE_ROOT_VARIABLE = "AGENT_INSTRUCTIONS_MACHINE_ROOT";
