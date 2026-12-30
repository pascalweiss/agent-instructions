# agent-instructions: Architecture

Synthesizes `docs/REQUIREMENTS.md` and the decisions in `docs/ADR/` into one coherent
picture. Nothing here introduces a new decision; where this document states something a
reader would expect an ADR to justify, the ADR is cited rather than repeated.

## 1. Context and Scope

**What is inside this system:** a local command-line tool that reads one repository's own
authoring area for AI agent instructions and writes that repository's native instruction
files for four AI coding CLIs (Claude, Codex, Antigravity, OpenCode), inside that same
repository's working tree. At the machine level it reads the machine source the same way,
and it also reads the packages that source declares (ADR-013).

**What is explicitly outside it:**

- The tool never contacts a network.
- It never writes a repository other than the one it was pointed at. The packages it reads
  at the machine level are read and never fetched, pulled or written (FR-33).
- It is not itself a runtime dependency of anything it produces (NFR-2, NFR-3).
- It has no server component and no daemon.

```mermaid
flowchart LR
  Pascal((Pascal)) -->|edits fragments,\nruns the CLI| Tool[agent-instructions]
  Tool -->|writes committed files| Repo[(A repository's\nworking tree)]
  Repo -->|reads its own\nnative file| Claude[Claude Code]
  Repo -->|reads AGENTS.md| Codex
  Repo -->|reads AGENTS.md\nand .agents/rules/| Antigravity
  Repo -->|reads AGENTS.md| OpenCode
  Pascal -->|git add, commit, push| Repo
  Repo -->|reads the committed files,\nchanges no instructions| Elsewhere[An agent without the tool]
  Packages[("Packages: other repositories'\nskill directories, checked out")] -.->|read at machine level only| Tool
```

Three systems this tool touches but does not integrate with directly, worth naming because
they shaped several decisions:

- **Git.** Every output this tool produces is an ordinary tracked file; drift is git's
  problem to resolve, never this tool's (`docs/REQUIREMENTS.md` §1.1 is the canonical
  statement of this and why it is called out explicitly).
- **Whatever runs agents without the tool.** An orchestrator's disposable clone, or any
  other place an agent runs without the tool, reads the committed files and needs nothing
  from this tool (NFR-2). Which of those files it hands an agent is decided in its own
  configuration, which this tool never reads; its job ends at "the right files exist and
  are correct" (ADR-011, as revised). The default rule tells such an agent to change no
  instructions (ADR-012).
- **The packages a machine source declares.** These are directories of finished skills
  that other repositories ship, such as envi's `agent-skills/` (ADR-013).
  - The tool reads them as their checkouts stand on the machine, and only at the machine
    level.
  - Keeping a checkout current is the integrator's work, and so is deciding which
    packages to trust and what to review before an update.

## 2. Solution Strategy

Four decisions carry the whole design; each is an ADR, this is the one-paragraph version
of each:

1. **One fragment per topic, not one big file, rendered into each provider's own full
   native structure** (ADR-001). Frontmatter carries `tags`, `core`, `kind` and
   `description`, and on the three invoked kinds one verbatim block per provider
   (ADR-009). This
   mirrors `.claude/rules/*.md`, a shape already proven across several repositories,
   generalized to be provider-neutral. Every rule reaches every provider; `core` only
   says which rules form Claude Code's entry file rather than one of its rules files.
2. **Capability kinds are modeled by intent, not by a fixed four-file mapping** (ADR-005).
   A `kind: rule` fragment is loaded at session start on every provider; a
   `kind: skill`/`kind: subagent` fragment has only its name and description read there
   and its body on demand (`docs/PROVIDERS.md`, "Skills: convergence", "Subagents:
   convergence"), so `core` has nothing to place and the loader refuses `core: true` on
   those kinds. A `kind: command` fragment rides along with its corresponding skill for
   Codex and Antigravity, and becomes its own artifact only for Claude Code and OpenCode.
3. **Cross-repository reuse and machine-level scope are the same compiler, reconfigured,
   not new compiling machinery** (ADR-002, ADR-003). Cross-repo reuse is cut for the first
   version entirely. Machine-level scope reuses the identical compilation logic, only the
   output-path mapping changes: its source is an ordinary git repository of its own, and
   every provider directory, Claude Code's included, is an output. The machine level has
   one input a repository lacks: the packages its source declares. A reader only the
   machine level has copies their skills into the same skill directories as the source's
   own, and compiles none of them (ADR-013, ADR-003 as amended).
4. **Correctness is checked, not assumed** (ADR-004, and the empirical work in
   `docs/REQUIREMENTS.md` §3.1). A lightweight `--check` flag catches a stale commit
   before it ships, writing nothing while it does. A managed repository is meant to run
   it in its pipeline and to carry a rule telling every agent that its instruction files
   are compiled, so that a hand edit is discouraged before it happens and caught if it does
   (ADR-012). Vendor documentation was treated as a hypothesis, not a fact: every
   provider path the mappings rest on was confirmed by directly running each CLI, against
   a probe repository or, for the paths outside any repository, a scratch home, rather
   than trusted from docs alone (`docs/PROVIDERS.md`, "Empirical verification").

## 3. Building Block View

```mermaid
flowchart TB
  subgraph input [Input]
    FA["Authoring area\n(fragments: tags, kind, core, description,\nprovider blocks)"]
  end

  FL["Fragment Loader\nparses and validates frontmatter"]
  RC["Rule Compiler (ADR-001)\nkind: rule only"]
  SC["Skill/Subagent/Command Compiler (ADR-005)\nkind: skill, subagent, command"]
  PR["Package Reader (ADR-013)\nmachine target only:\ndeclared packages' skills, copied"]
  OW["Output Writer\nper-target path mapping (ADR-003)"]
  CE["Check Engine (ADR-004)\nreports the plan instead of applying it"]
  CLI["CLI entrypoint"]
  IN["Onboarding (init) (ADR-008)\nexisting files to fragments, once"]

  FA --> FL
  FA -.->|"packages.json,\nmachine level only"| PR
  FA -.->|"settings.json"| RC
  FL -->|"kind: rule"| RC
  FL -->|"kind: skill / subagent / command"| SC
  RC --> OW
  SC --> OW
  PK[("Packages\n(other repositories'\nskill directories)")] --> PR
  FL -.->|"own skill and\ncommand names"| PR
  PR --> OW
  OW --> Repo[("A repository's working tree,\nor the provider directories")]
  CLI --> FL
  CLI -.->|"init"| IN
  IN --> Repo
  CLI -.->|"--check"| CE
  Repo -.read while planning.-> OW
  OW -.the plan, unapplied.-> CE
```

**Fragment Loader.** Reads every fragment in the authoring area, parses its frontmatter,
and groups fragments by `kind`. Rejects a fragment with an unrecognized `kind` rather than
silently treating it as a rule (FR-1, FR-10). It also enforces the two fields whose meaning
depends on the kind (ADR-005): `core: true` is refused on a skill, command or subagent,
whose bodies no provider loads at session start, and `description` is required on a skill
and a subagent, optional on a command, and refused on a rule. Both refusals name the file
and the line, so a fragment nothing could invoke is reported rather than compiled with a
blank field. It also refuses a name that cannot become a path segment, since every
compiler builds one out of it: an empty name, `.` or `..`, one carrying a backslash, and
a pair whose names differ only in case, which is one output file on a case-insensitive
filesystem and two anywhere else. One bad fragment never ends the load: every problem in
a run is collected and reported together.

A directory named like a fragment beside it is that fragment's resource directory
(ADR-010): it is read file by file, text as text and anything else as bytes, never searched
for fragments, and refused beside anything but a skill.

It also reads the provider blocks (ADR-009), and checks them against both mappings at
once, since a fragment has to load the same way whichever target it is compiled for. A
block is refused on a rule, for a provider that has no file of the fragment's kind under
either mapping, when it sets a field the compiler writes itself (the name above all, which
stays the file's base name), and when two providers that read one skill file write the
same key differently. It reads a block's top-level keys and nothing else: values pass
through untouched, which is what lets a block carry anything its provider accepts.

**Settings.** `settings.json` at the top level of the authoring area says what a target
requires of its own compile (`src/settings.ts`, ADR-011). It takes one setting,
`requireCodexDefaultLimit`: with it, an `AGENTS.md` larger than Codex reads by default is
refused after rendering and before anything is planned, so a compile and a check fail alike
and write nothing (FR-34). Without the file nothing is required. Like `packages.json` it is
not an `.md` file, so the loader does not see it, and unlike `packages.json` both targets
read it.

**Onboarding (`init`).** Runs once per target, before the pipeline above can run at all,
and is the only part of the tool that reads a hand-written instruction file rather than a
fragment (ADR-008). It turns `CLAUDE.md` and each `.claude/rules/*.md` into fragments
(`src/rule-migration.ts`), deletes and modifies nothing, and seeds the manifest with the
paths it migrated from so the first compile does not refuse them (ADR-007, as amended). It
refuses rather than classifies: a repository holding any entry file other than the root
`CLAUDE.md`, or a rules file scoped with `paths:` frontmatter, is sent back to a human
first. It also migrates the skills, commands and subagents in Claude Code's own
directories (`src/capability-migration.ts`, ADR-008 as amended): the description becomes
the fragment's field, every other frontmatter key a `claude:` block (ADR-009), a skill's
other files its resource directory (ADR-010), and a missing description the opening
paragraph of the text, reported. A symlinked one is external and stays with its source; a
file placed by hand in another provider's directory is reported rather than migrated. For
a repository it also writes the one fragment it does not migrate, the default rule
`rules/agent-instructions.md` with `core: true`, which heads both entry files after the
first compile and tells every agent where to change them (ADR-012); a repository's own
rules file of that name is migrated instead. Not a stage of a compile, and nothing
downstream depends on it having run other than by the authoring area existing.

**Rule Compiler.** Implements ADR-001 exactly: renders `CLAUDE.md`'s body from the
`core: true` fragments, one `.claude/rules/<name>.md` per `core: false` fragment, and
`AGENTS.md`'s body from every rule fragment, core first. The rendering itself names no
file; a separate per-target mapping does, which is what lets the same rendering reach
the repository paths or the machine-level ones (ADR-003) and lets the Check Engine diff
it without touching the target. Neither mapping produces a symlink or a pointer line.
The repository mapping produces no `GEMINI.md`, since Antigravity reads `AGENTS.md`
(`docs/PROVIDERS.md`, "Antigravity: entry file"); the machine-level mapping does produce
`~/.gemini/GEMINI.md`, one of Antigravity's global entry files (ADR-001 as corrected,
ADR-003). It writes none of the others ("Antigravity: machine-level paths"), since every
copy would hand Antigravity every rule once more, and onboarding refuses each while it
holds content (ADR-003). It also produces `~/.codex/AGENTS.md`, Codex's global file, which
the mapping left out until a run showed Codex reading it (ADR-003, as amended in
AINST-25).

Since ADR-011 the repository mapping also writes every rule as its own always-on file in
`.agents/rules/`, because Antigravity reads only so much of any one file ("Antigravity:
limits").

**Skill/Subagent/Command Compiler.** Implements ADR-005. Like the Rule Compiler it
renders and names without writing, and it has the same two per-target path mappings; what
differs is that its artifacts carry frontmatter a provider reads, the name and description
it shows to decide whether to invoke the fragment at all, so the file itself differs per
provider and not only its location.

Each mapping is a table of rows, one per artifact a fragment of some kind becomes, and
each row names the providers that read that file. Everything else is derived from the
rows: the paths, the directories `init` reports, and which provider blocks a file carries,
which is every block of every provider reading it (ADR-009). So the two copies of a skill
can differ: `.agents/skills/` carries Codex's, Antigravity's and OpenCode's blocks,
`.claude/skills/` Claude Code's and OpenCode's, because OpenCode reads both copies and
lists one (`docs/PROVIDERS.md`, "OpenCode: skills"). A block whose provider gets no file
under the target being compiled is reported as a warning, since it would be right under
the other mapping. A skill's resource files go beside every `SKILL.md` it becomes, which
is the one kind of output this compiler copies rather than renders, and the one the Output
Writer compares as bytes.

A `kind: skill` fragment becomes two files: `.agents/skills/<name>/SKILL.md`, which Codex,
Antigravity and OpenCode all read, and `.claude/skills/<name>/SKILL.md`, because Claude
Code reads no `.agents/` path (`docs/PROVIDERS.md`, "Skills: convergence"). **A
`kind: subagent` fragment has no such convergence to aim at** ("Subagents: convergence")
and becomes one file per provider that has the mechanism: `.claude/agents/<name>.md`,
`.agents/agents/<name>/agent.md` for Antigravity alone, and `.opencode/agents/<name>.md`,
whose frontmatter differs from the other two because OpenCode takes the name from the file
name and wants a `mode` ("OpenCode: subagents"). Nothing is produced for Codex, which
reads no subagent file inside a repository, and that absence is a property of the mapping
rather than a check elsewhere.

A `kind: command` fragment becomes its own file for Claude Code (`.claude/commands/`) and
OpenCode (`.opencode/commands/`), both genuinely separate mechanisms there. Codex and
Antigravity invoke a skill as their command, so for them the command travels as a skill:
the skill fragment of the same name where there is one (FR-11), and otherwise a stand-in
skill this compiler writes from the command, with `disable-model-invocation: true` so it
stays invoked by name where the provider honours that (FR-21, ADR-005 as amended). The
stand-in rows carry no provider blocks, and the loader refuses a command without a
description when it has no skill of its name, since the stand-in needs one. What is left
to check is a command whose body (or authored description) has drifted from its skill's:
that is content those two providers cannot reach, and nothing on disk would show it, so
the compiler reports it as a warning. A warning withholds no file and fails no run; it is
one of the two things this pipeline says that are neither an output nor a refusal. The
other is a note, which names a setting the reading machine needs and finds no fault with
the output (ADR-011).

The machine-level mapping sends the same renderings to each provider's own global
directory, and each of those paths was run against a fixture placed at it
(`docs/PROVIDERS.md`, "Machine-level paths"), which was not true when the mapping was
written. Two of its rows differ from the repository mapping for reasons the project-level
result could not have predicted. Antigravity's subagents go to
`~/.gemini/config/agents/<name>/agent.md`, a global directory beside its skills, where
vendor documentation had named only a plugin bundle's `agents/` ("Antigravity:
machine-level paths"); the row exists because a global directory was found, not because
the bundle path was solved, and AINST-53 moved it, with Antigravity's skills, to where agy
keeps both now. And Codex, which reads no subagent file inside a repository, does read a
personal `~/.codex/agents/<name>.toml` ("Codex: machine-level paths"), so the machine
mapping writes one there: TOML with a `developer_instructions` field, the
one artifact that is not Markdown, rendered as a third subagent shape of this compiler
(ADR-005, as amended). Commands go to `~/.claude/commands/` and
`~/.config/opencode/commands/`, the same two providers as in a repository; OpenCode's row
arrived with AINST-25, once its global directory had been run.

**Package Reader.** This is where packages enter, at the machine target only (ADR-013).
It runs after the Fragment Loader, beside the Skill/Subagent/Command Compiler, and hands
its files to the Output Writer with theirs. Its work, in order:

1. **It reads the declaration**, `packages.json` at the top level of the authoring area,
   which the loader does not see because it is not a `.md` file.
2. **It resolves each path** against the home directory the run's defaults lie under
   (FR-26). It refuses a path that is, holds or lies inside the machine source or a
   directory the run writes, using the same comparisons the CLI entrypoint applies to the
   root.
3. **It reads each package as a directory of skills**, one per subdirectory, and refuses a
   missing package or a malformed skill (FR-31). It reads only `name` and `description`
   from a skill's frontmatter.
4. **It checks every package skill's name** against the skill and command fragments the
   loader produced, and against every other package (FR-30). It folds case and Unicode
   normalization as the loader does, so a collision is refused before anything is written.
5. **It hands over each skill's files**, `SKILL.md` included, byte for byte with their
   executable bits. They go to each skill directory of the machine mapping, taken from the
   capability compiler's skill rows, so a package skill lands exactly where a skill of
   the source's own does.

Nothing is rendered. Like a skill's resource files, these are copies the Output Writer
records, prunes and compares as bytes. A repository target has no Package Reader, and
refuses a `packages.json` in its authoring area (FR-32).

**Output Writer.** Takes both compilers' output, and at the machine level the Package
Reader's copies, and writes it all to disk. The compilers name each file relative to a
repository's root, or, at the machine level, relative to a home directory by the provider
directory it lies in (`.codex/AGENTS.md`); the writer resolves either into a path on disk
(`locate`, `src/target.ts`) and owns everything about touching the filesystem. Removes
previously generated files that no longer correspond to any current fragment or package
skill, which is what makes a compile run idempotent (FR-5). A file it does not own is
refused rather than overwritten, decided by the manifest (ADR-007): a repository's inside
its authoring area, the machine's per machine in the state directory, recording where each
provider directory was so that a variable that moved one stops the next run. A machine
target writes nothing inside its root, so the "output stays inside the target" rule is
relaxed by an explicit declaration rather than dropped, and the manifest still records
every path a run produces (ADR-003). A target declares two kinds of destination: its rules
files by name, and the directories its skills, subagents and rules directories hold, since
those are one artifact per fragment and cannot be listed by name. Both lists are closed,
and a path below a declared directory goes through the same segment check as a path inside
a repository, so nothing climbs back out of one.

It also removes a directory that a deletion emptied, walking up until something is left or
until it reaches a path the target does not own, and reports what it removed. A skill is a
directory holding one file, so without that a pruned skill would leave an empty directory
nothing ever reports: git does not track one, and at the machine level the output is not
in a repository at all. That removal is the one destructive act here the manifest does not
gate, emptiness standing in for ownership, which ADR-007 as amended settles deliberately:
directories are not recorded in the manifest, and an empty one that somebody else left in
the ancestor chain of a pruned artifact goes with it.

Two refusals happen before anything is written. A directory on the way to an output path
that is a symlink stops the run, because every ownership answer below such a link is about
another tree: the write would follow it, the manifest would record the path as if it had
not, and a later prune would delete a file somewhere else entirely. `init` has refused the
same shape since it was written, and this is the half a compile was missing. And two
compilers producing one path is a wiring error rather than a silent overwrite, which is
the invariant that matters once a command fragment starts sharing an artifact with its
skill (FR-11).

**Check Engine.** Answers whether a compile would change anything, and changes nothing
finding out (ADR-004). The Output Writer already works out what a run would change before
it changes it, and does so by reading only; the Check Engine takes that plan and renders
it as a unified diff, file by file, rather than applying it, and the command exits
non-zero when there is anything to render. It shares the Fragment Loader, both compilers,
the Package Reader and the Output Writer's planning, and reimplements none of them, so the
check and the compile it predicts cannot disagree. Nothing is written, to the target or to
a temporary location either: the command returns before the write rather than undoing one.

**CLI entrypoint.** The only thing installed on a machine (NFR-6). Takes a target path,
an optional `--machine` saying that path is the machine-level source rather than a
repository, an optional `--check`, and nothing else. It has no configuration file of its
own beyond the authoring area: the fragments, the settings beside them (ADR-011), and at the
machine level the package declaration (ADR-013). At the machine level it resolves every directory a run
writes from the environment (FR-26, `src/machine-locations.ts`) and refuses, before the
pipeline starts, a root that is or holds one of them and a write into the live ones from
any root but the configured main checkout (FR-27). The environment is a parameter of the
entrypoint rather than read where it is used, so a test states all of it and the mode is
exercised against a scratch home instead of the machine's real files.

## 4. Runtime View

**Compiling after an edit** (Journey 01, the common case):

```mermaid
sequenceDiagram
  actor Pascal
  participant CLI
  participant FL as Fragment Loader
  participant RC as Rule Compiler
  participant SC as Skill/Subagent/Command Compiler
  participant OW as Output Writer
  participant Repo as Target working tree

  Pascal->>CLI: agent-instructions compile <path>
  CLI->>FL: read the authoring area
  FL-->>CLI: fragments grouped by kind
  CLI->>RC: compile kind: rule fragments
  RC-->>CLI: CLAUDE.md body, .claude/rules/*.md, AGENTS.md body
  CLI->>SC: compile kind: skill/subagent/command fragments
  SC-->>CLI: .agents/skills|agents/*, .claude/skills|commands|agents/*, .opencode/commands|agents/*
  CLI->>OW: write everything, prune stale generated files
  OW->>Repo: AGENTS.md, CLAUDE.md, .claude/*, .agents/*, .opencode/*
  Pascal->>Repo: git diff, git add, git commit
```

**Checking before a commit** (ADR-004):

```mermaid
sequenceDiagram
  actor Pascal
  participant CLI
  participant OW as Output Writer
  participant CE as Check Engine
  participant Repo as Committed working tree

  Pascal->>CLI: agent-instructions compile --check <path>
  Note over CLI: loads and renders exactly as a compile does
  CLI->>OW: what would writing this change?
  OW->>Repo: read every output path
  OW-->>CLI: the plan: writes, prunes, manifest
  CLI->>CE: render the plan
  alt the plan changes nothing
    CE-->>Pascal: exit 0
  else the plan changes something
    CE-->>Pascal: exit 1, and the diff
  end
  Note over CLI,Repo: the plan is never applied, and nothing is written
```

**Compiling machine-level instructions** (ADR-003) is the first sequence, run
as `agent-instructions compile --machine <source>` from the machine source's main
checkout, with the path mapping switched to `~/.claude/CLAUDE.md`, `~/.claude/rules/`,
`~/.config/opencode/AGENTS.md`, `~/.gemini/GEMINI.md` and `~/.codex/AGENTS.md` instead of a
repository root, plus each provider's global skills, commands and agents directories, each
directory where the environment puts it. One component joins it there, the Package Reader:
after the loader it copies the declared packages' skills into the same skill directories,
and the Output Writer writes them with everything else (ADR-013). Onboarding runs
first there too, reading Claude Code's directory into the new source, and is the step that
claims the files that already exist. A worktree of the source runs the same sequence with
`--check` against the live directories, or writes into a scratch home.

## 5. Deployment View

A single local CLI, TypeScript on Node (ADR-006), installed once per machine (NFR-6):
from the package attached to a GitHub release, or from a clone via `npm link` or its `bin/`
directory on the PATH. It is on no package registry (ADR-014). It reads and writes only the
local filesystem: the authoring area and the target working tree, or at the machine level the
provider directories and its own state directory, plus the declared packages, which it only
reads. No server, no daemon, no network call, no credential of its own.

Consequences of this shape:

- **An agent's disposable clone needs nothing from this tool.** Whatever the tool last
  produced is already committed; the agent reads ordinary files (NFR-2, NFR-4), and
  without the tool it changes no instructions (ADR-012).
- **A checkout on a machine without the tool installed still works**, it just cannot
  regenerate its instructions there. Accepted in ADR-005's predecessor discussion:
  regenerating only ever happens where Pascal is actively editing instructions.
- **A repository's pipeline is the one place the tool runs that is not a workstation**
  (ADR-012). Its job obtains a pinned version, runs `compile --check` and writes nothing
  back. A repository anywhere downloads the package of the release `v<version>`
  (`docs/GUIDE.md`, "In a pipeline"). A pipeline that can reach a clone of
  the repository may build the tag with `npm ci` instead.
- **The machine source is shared across Pascal's machines by pulling it**, and each
  machine's provider directories change only when `compile --machine` runs there, from
  the checkout `AGENT_INSTRUCTIONS_MACHINE_ROOT` names; the manifest that run reads is
  that machine's own (ADR-003, ADR-007).
- **The packages are kept current by the integrator, not by this tool** (ADR-013, FR-33).
  - A machine-level compile copies each package as its checkout stands, so whatever
    updates the checkout decides what the next compile activates.
  - Whoever owns the machine source decides how a package is updated and what is reviewed
    before it is.
  - Every declared package has to be cloned on every machine, since a missing one refuses
    the compile.
