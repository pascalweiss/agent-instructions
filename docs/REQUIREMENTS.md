# agent-instructions: Requirements

## Table of Contents

1. [Objective](#1-objective)
2. [Scope](#2-scope)
3. [Prior Art](#3-prior-art)
4. [Functional Requirements](#4-functional-requirements)
5. [Non-Functional Requirements](#5-non-functional-requirements)
6. [Open Questions](#6-open-questions)
7. [Field Definitions](#7-field-definitions)

## 1. Objective

Inside a single repository, maintain one authoring area for AI agent instructions that is
not tied to any single provider's file format, and compile it into the native instruction
file(s) each supported AI coding CLI expects (Claude, Codex, Antigravity, OpenCode),
committed as ordinary files in that repository's own working tree.

The problem this solves is already visible without this tool:
`.claude/rules/git-worktrees.md` exists independently in at least four repositories with
materially different, hand-diverged content. Each repository solved "one convention,
several CLI-native shapes" by hand, inconsistently.

This covers `kind: rule` fragments only (§1.2). Skills, Commands and Subagents compile
through an entirely different path, not shown here, see ADR-005 and §3.1: no provider
loads any of their bodies at session start, only their name and description, and where
those bodies go is decided per provider rather than by one shared location
(`docs/PROVIDERS.md`, "Skills: convergence", "Subagents: convergence").

```mermaid
flowchart LR
  A["Authoring area\n(kind: rule fragments)"] --> C[Compiler]

  C -->|"core: true"| CL["CLAUDE.md body"]
  C -->|"core: false (default)"| RU[".claude/rules/*.md\n(one file per fragment)"]
  C -->|"every rule, core first"| AG["AGENTS.md body"]
  C -->|"every rule"| AR[".agents/rules/*.md\n(one file per fragment)"]

  CL --> Claude
  RU -->|auto-loaded| Claude
  AG --> Codex
  AG --> Antigravity
  AG --> OpenCode
  AR -->|auto-loaded| Antigravity
```

Every provider is given its own full native structure, rendered independently from the
same fragments: Claude Code an entry file plus a rules directory, Codex and OpenCode an
entry file holding everything, since they have no rules directory to load, and
Antigravity that same entry file plus a rules directory of its own, holding each rule as
its own file (ADR-011). No generated file links to or refers to another, so no provider is
handed the same content twice, with the one exception ADR-011 accepts: Antigravity reads
`AGENTS.md` beside its rules directory and so sees the part of it within its per-file
limit twice (`docs/PROVIDERS.md`, "Antigravity: limits").

Everything the compiler produces lands inside the same repository's working tree and is
committed like any other change (FR-2). See ADR-001 for why fragments split this way,
ADR-011 for Antigravity's rules directory, and ADR-005 for the Skills/Commands/Subagents
path this diagram does not cover.

### 1.1 What this is explicitly not

This is not a cross-repository synchronization tool. No mechanism in scope for this
initiative updates a repository other than the one it was run against, and no mechanism
bypasses git. If two branches or worktrees of the same repository disagree about
instructions, that is resolved by git itself (merge, rebase), exactly like any other
content conflict.

This is worth stating plainly, and is referenced rather than re-derived everywhere else in
these docs. This tool is a generator: unlike ordinary application code, where "it lives in
git" needs no comment, a generator's whole job is producing output from a source, and
whether that output is committed or regenerated at runtime is a genuine, consequential
choice, not a default (compare a `dist/` folder, deliberately not committed, against a
checked-in lockfile). Here it is committed, which is also what makes NFR-2 possible: an
Agentflow pod's disposable clone has no extra tooling and cannot regenerate anything
itself, so the output has to already be there. "Build a sync mechanism" is also the
natural first instinct for this class of problem (one source, many places it should
reach), which is exactly why this boundary is kept explicit rather than assumed obvious.

**One mechanism reads another repository: the packages a machine source declares
(ADR-013).** It reads them as their checkouts stand on that machine, and it never fetches,
pulls or writes one (FR-33). Keeping a package current is the integrator's work, done
with git before the compile.

### 1.2 Capability kinds

An AI coding CLI does not offer one instruction surface, it offers several, and this tool
treats them as siblings. "Rules" (passive, auto-loaded context) is only one of them;
naming only Rules and leaving the others implicit would silently scope this tool down to
a quarter of its actual job.

**Capability** names one authored piece of content: a rule, a skill, a command, or a
subagent definition. **Capability kind** names which of those four it is.

Full detail on how each provider realizes each capability kind, what is confirmed by
vendor documentation versus by directly testing the installed CLI, lives in
`docs/PROVIDERS.md`, not here: this document stays focused on what follows for the tool's
own design. Two consequences from that reference document shaped ADR-005 directly:

- **A second convergence point beyond `AGENTS.md`, and it covers Skills only.** Three
  providers read `.agents/skills/` and Claude Code does not, so a Skill needs one placement
  step for three providers and its own `.claude/skills/` copy for the fourth
  (`docs/PROVIDERS.md`, "Skills: convergence"). **Subagents have no such point**: each
  provider that reads a subagent file inside a repository reads a directory of its own,
  and Codex reads none there, so a Subagent is a placement step per provider ("Subagents:
  convergence").
- **Skills and Commands are not always two things.** Claude Code keeps them structurally
  separate; Codex and Antigravity fuse them, a skill file auto-converting into a slash
  command ("Codex: commands", "Antigravity: commands"). Modeling "Commands" as a fully
  independent fourth compilation path would mean authoring some providers' content twice
  for one native mechanism.

## 2. Scope

### 2.1 In scope for the first version

- Compiling one repository's own authoring area into Claude's, Codex's, Antigravity's and
  OpenCode's native instruction file conventions, inside that repository's working tree.
- At the machine level, copying the skills of the packages the machine source declares
  into every CLI's global skill directories, beside its own (FR-28 to FR-33, ADR-013).
  A package is another repository's directory of finished skills, not a fragment, so this
  is not the fragment reuse FR-8 defers.
- Every rule reaching every provider at session start, with the authoring area saying,
  for Claude Code, which distinguishes an entry file from a rules directory, which
  fragments belong in the entry file (FR-4, FR-15).
- Onboarding a repository that already has hand-written instruction files without
  discarding that content, and telling every agent in it that its instruction files are
  compiled from then on (FR-25).
- A drift check a repository's pipeline runs against a pinned version of the tool
  (NFR-7), documented as one job to copy rather than generated into the repository.
- Naming all four capability kinds (§1.2: Rules, Skills, Commands, Subagents) explicitly
  in the tool's model, so none is out of scope by omission. Compilation ships in order of
  design-readiness: Rules first (ADR-001, already fully designed), Skills and Subagents
  next (running the CLIs settled where each provider reads them, §3.1, so ADR-005's
  Claude-specific skill copy applies unconditionally and a Subagent is a placement step
  per provider), Commands modeled per provider rather than as a naive fourth independent
  kind (ADR-005). Being sequenced second is not the same as being deferred indefinitely,
  the way FR-8 below actually is.
- **Rules matter most for Agentflow specifically, which sharpens why Rules is sequenced
  first.** Skills and Subagents are invoked, by a human typing a name or by a model
  matching a description to an active task; an unsupervised Agentflow pod has no human to
  invoke one, and §3.1 confirmed no provider even loads a Skill's or Subagent's body
  automatically. So the compilation Agentflow actually depends on is Rules; Skills and
  Subagents are primarily a benefit for interactive, local use of the same repository.

### 2.2 Explicitly deferred, not decided yet

- Reusing the same fragment across more than one repository (FR-8). If this is wanted at
  all, the mechanism is git-native (for example a shared fragments repository added as a
  submodule to each consumer), never this tool synchronizing repositories directly. Cut
  for the first version pending its own decision.
- Any provider beyond the four named above.

Machine-level scope (FR-9) is **not** on this list: ADR-003 already settled it in scope,
reusing the same compiler with a different output-path mapping, from a source that is an
ordinary git repository of its own.

## 3. Prior Art

Checked before writing these requirements, 2026-09-01:

- `~/.envi/agent-skills/` plus the `envi-agent-sync` script: a working symlink mechanism
  for Claude/OpenCode **skills**, which already share an identical `SKILL.md` format, so
  no content transformation is needed, only placement. Nothing analogous exists for
  `CLAUDE.md`/`AGENTS.md`/rules content, which genuinely differs per provider.
- `~/dev/mattpocock-skills`: same shape, third-party, skills only, distributed elsewhere
  via a separate `npx skills@latest` installer.
- Agentflow's own `agent_instructions.keep`: subtractive only. It prunes a fixed candidate set of files from a pod's disposable clone
  before a run and restores them afterward; it never generates or transforms content.
- No existing "instruction compiler" of any kind was found among the author's own
  repositories.
- Provider file/discovery conventions for all four CLIs, across every capability kind:
  `docs/PROVIDERS.md`. The one fact used directly below is the split between an entry file
  plus a rules directory (Claude Code, Antigravity) and an entry file alone (Codex,
  OpenCode), under "Entry files" and "Rules directories" there. FR-4 is shaped around it.

### 3.1 Empirical verification, not just vendor docs

Vendor documentation describes intended behavior, not always what a given installed
version actually does. Every provider-behavior claim this document relies on was checked
by directly running the CLI against a controlled probe repository, or, for the paths
outside any repository, against a scratch home holding one fixture (AINST-19); method and
full findings are in `docs/PROVIDERS.md`. The one conclusion drawn directly into a
requirement: no provider tested auto-loads a Skill's or Subagent's full body at session
start, only Rules-kind content does ("Skills: convergence", "Subagents: convergence"),
which is why FR-4 is scoped to `kind: rule` fragments only.

A second conclusion is about the method rather than about a provider, and it is why §4.1
names paths one at a time. **A machine-level path cannot be inferred from its project-level
counterpart**, in either direction: a provider that reads a shared project directory may
read only its own global one, and a provider that reads no project file of some kind may
still read a personal one. Both happened when the machine-level paths were finally run
(`docs/PROVIDERS.md`, "Machine-level paths").

## 4. Functional Requirements

Every requirement is one row: one sentence with an upper-case BCP 14 modal verb, the
priority that verb projects, a status, and what the row derives from. The explanation and
history that used to sit inside the requirements are below the tables, in §4.1 and §4.2,
and the field meanings are in §7. IDs are never renumbered or reused; a gap is a split or
a retirement, and says so in its row.

### Authoring and output

| ID | Requirement | Priority | Status | Traceability |
|---|---|---|---|---|
| FR-1 | The authoring area MUST hold a target's agent instructions as fragments in a format that is not any single CLI's native format. | Must Have | Implemented | UJ-01, ADR-001, ADR-007 |
| FR-2 | When run against a target, the tool MUST write the native instruction files that each of the four supported CLIs reads, as ordinary files ready to commit. | Must Have | Implemented | UJ-01, ADR-001, ADR-003 |
| FR-14 | The tool MUST NOT write a file anywhere its target does not declare as an output location (§4.1). | Must Have | Implemented | FR-2 (split from it), ADR-003, ADR-007 |
| FR-3 | The files generated for the four providers MUST carry the same rules, differing only in the shape each CLI's own discovery convention requires. | Must Have | Implemented | UJ-01, ADR-001 |
| FR-5 | When run again against an unchanged authoring area, and at the machine level unchanged declared packages (FR-28), the tool MUST leave the target unchanged. | Must Have | Implemented | UJ-02, ADR-007, ADR-013 |
| FR-6 | When a target that already holds hand-written instruction files is onboarded, the tool MUST NOT discard their content. | Must Have | Implemented | UJ-01, ADR-008 |
| FR-25 | When a repository is onboarded, the tool MUST write a core rule fragment telling every agent that the instruction files are compiled and where to change them, unless a rules file of that fragment's name is migrated in its place. | Must Have | Implemented | FR-4, ADR-008, ADR-012 |
| FR-9 | The tool MUST compile the machine-level instructions, kept in a source repository outside every provider directory, with the same compiler as a repository, writing them to each CLI's own global locations (§4.1). | Must Have | Implemented | ADR-003 |
| FR-26 | The tool MUST resolve every directory a machine-level compile writes from an environment variable of its own, falling back to the CLI's own variable for that directory where one is verified, and then to its default location. | Must Have | Implemented | FR-9, ADR-003, ADR-007 |
| FR-27 | When compiling a machine source other than the main checkout the environment names, the tool MUST NOT write into any directory a CLI reads on the machine. | Must Have | Implemented | FR-9, ADR-003 |

### Rules

| ID | Requirement | Priority | Status | Traceability |
|---|---|---|---|---|
| FR-4 | Every `kind: rule` fragment MUST reach every provider at session start, with no per-fragment choice deciding whether it does. | Must Have | Implemented | UJ-01, UJ-03, ADR-001 |
| FR-15 | The fragment format MUST let a rule fragment state, through an explicit frontmatter field, that it belongs in Claude Code's entry file rather than in its rules directory. | Must Have | Implemented | FR-4 (split from it), ADR-001 |
| FR-34 | Where a target's authoring area requires Codex's default size limit (§4.2), the tool MUST refuse to compile an `AGENTS.md` larger than that limit, naming its size and the limit. | Must Have | Implemented | FR-4, ADR-011 |

### Skills, commands and subagents

| ID | Requirement | Priority | Status | Traceability |
|---|---|---|---|---|
| FR-10 | The fragment format MUST accept all four capability kinds: rule, skill, command and subagent. | Must Have | Implemented | §1.2, ADR-005 |
| FR-11 | Where a provider fuses Skills and Commands into one artifact (Codex, Antigravity), the tool MUST NOT require a separate command fragment for it. | Must Have | Implemented | ADR-005 |
| FR-16 | Where a provider keeps Commands apart from Skills (Claude Code, OpenCode), the tool MUST write each command fragment as that provider's own command file. | Must Have | Implemented | FR-11 (split from it), ADR-005 |
| FR-12 | The tool MUST write every skill, command and subagent fragment to each location its target's providers read for that kind (§4.1), and to no other. | Must Have | Implemented | FR-9, ADR-003, ADR-005 |
| FR-13 | The fragment format MUST accept, on a skill, command or subagent fragment, one block of frontmatter per provider. | Must Have | Implemented | ADR-009 |
| FR-17 | The tool MUST write each provider block's lines verbatim into every artifact that provider reads for the fragment. | Must Have | Implemented | FR-13 (split from it), ADR-009 |
| FR-18 | The loader MUST refuse a provider block that sets a field the tool writes itself, a fragment's name above all. | Must Have | Implemented | FR-13 (split from it), ADR-005, ADR-009 |
| FR-19 | The loader MUST refuse a provider block on a `kind: rule` fragment. | Must Have | Implemented | FR-13 (split from it), FR-3, FR-4, ADR-009 |
| FR-20 | The tool MUST copy every file in a skill fragment's resource directory into every copy of that skill, for every provider. | Must Have | Implemented | ADR-010 |
| FR-21 | Where a command fragment has no skill of its name, the tool MUST compile it into a skill for Codex and Antigravity, invoked by name only. | Must Have | Implemented | FR-11, ADR-005 |
| FR-22 | When a target is onboarded, the tool MUST migrate every hand-written skill, command and subagent that is not a symlink into a fragment. | Must Have | Implemented | FR-6, ADR-008, ADR-009, ADR-010 |
| FR-23 | The tool MUST write every rule fragment as its own always-on file in Antigravity's rules directory, in addition to `AGENTS.md`. | Must Have | Implemented | FR-4, ADR-011 |
| FR-24 | Where a repository's `.agentflow.yaml` keeps a subset of the rules for pods, the tool MUST write `AGENTS.pod.md` holding exactly that subset. Retired in AINST-51 and replaced by nothing in this tool: it reads no other tool's configuration, and which files an orchestrator hands its agents is decided in that orchestrator (ADR-011, as revised). | Must Have | Retired | UJ-03, ADR-011 |

### Packages

| ID | Requirement | Priority | Status | Traceability |
|---|---|---|---|---|
| FR-28 | At the machine level, the tool MUST copy every file of every skill of every package its source declares, byte for byte and with its executable bit, into each machine-level skill location (§4.1). | Must Have | Implemented | ADR-013, ADR-010, FR-12, FR-20 |
| FR-29 | The tool MUST read a machine source's packages from one declaration file in its authoring area, which names each package by a path relative to the home directory. | Must Have | Implemented | ADR-013, FR-9, FR-26 |
| FR-30 | When a package skill shares its name with a skill or command of the machine source, or with another package skill, the tool MUST refuse the compile and name both sources. | Must Have | Implemented | ADR-013, FR-6, FR-21 |
| FR-31 | When the package declaration is malformed, or a declared package is missing, misplaced, empty or holds a malformed skill (§4.2), the tool MUST refuse the compile and write nothing. | Must Have | Implemented | ADR-013, ADR-007 |
| FR-32 | The tool MUST refuse a package declaration in a repository's authoring area. | Must Have | Implemented | ADR-013, ADR-002, NFR-7 |
| FR-33 | The tool MUST NOT fetch, pull or write a package. | Must Have | Implemented | ADR-013, NFR-3 |

### Later

| ID | Requirement | Priority | Status | Traceability |
|---|---|---|---|---|
| FR-7 | The tool MAY derive an Agentflow repository's `agent_instructions.keep` list from the tags that organize its fragments. Retired in AINST-51 with FR-24, for the same reason: the tool writes no other tool's configuration (ADR-011, as revised). | Could Have | Retired | UJ-04 |
| FR-8 | The tool MAY let one fragment be reused across repositories through a git-native mechanism, such as a shared fragments repository added as a submodule. | Could Have | Deferred | ADR-002, NFR-3 |

### 4.1 Output locations

FR-2, FR-9, FR-12 and FR-14 refer to this table rather than repeating it. Every path was
established by running the CLI against a fixture at that exact path; the evidence is in
`docs/PROVIDERS.md`, under the aspect of the kind ("Entry files" to "Subagents") for a
repository path and under "Machine-level paths" for a machine-level one.

| Kind | Repository | Machine level (each directory at its default, FR-26) |
|---|---|---|
| Rule, Claude Code | `CLAUDE.md`, `.claude/rules/<name>.md` | `~/.claude/CLAUDE.md`, `~/.claude/rules/<name>.md` |
| Rule, the other three | `AGENTS.md`; `.agents/rules/<name>.md` for Antigravity | `~/.config/opencode/AGENTS.md`, `~/.gemini/GEMINI.md`, `~/.codex/AGENTS.md`, `~/.gemini/config/rules/<name>.md` for Antigravity |
| Skill | `.agents/skills/<name>/SKILL.md` (Codex, Antigravity, OpenCode), `.claude/skills/<name>/SKILL.md` (Claude Code, OpenCode) | `~/.claude/skills/` (Claude Code, OpenCode), `~/.agents/skills/` (Codex, OpenCode), `~/.gemini/config/skills/` (Antigravity) |
| Command | `.claude/commands/<name>.md`, `.opencode/commands/<name>.md` | `~/.claude/commands/`, `~/.config/opencode/commands/` |
| Subagent | `.claude/agents/<name>.md`, `.agents/agents/<name>/agent.md` (Antigravity), `.opencode/agents/<name>.md`; nothing for Codex | `~/.claude/agents/`, `~/.gemini/config/agents/<name>/agent.md`, `~/.config/opencode/agents/`, `~/.codex/agents/<name>.toml` |

Everything in the machine-level column is the one declared exception to FR-14's "inside
the working tree": the machine target writes nothing inside its source, only a fixed set
of files and directories it names, each in a provider directory that FR-26 lets a variable
move, and not an opening for anything else (ADR-003). Beside them it writes one file of
its own, the machine manifest, in a state directory FR-26 lets a variable move as well,
`~/.local/state/agent-instructions/machine-manifest.json` by default (ADR-007).

A package skill (FR-28) goes to the machine-level skill row, the same three directories as
a skill of the source's own, and nowhere a repository's skill would go: packages exist at
the machine level only (FR-32).

### 4.2 Notes on the functional requirements

**FR-2 and FR-14.** For a repository the declared locations are always inside its working
tree. The machine-level target writes nothing inside its source and everything into the
provider directories, because that is where the CLIs keep their global files, except its
manifest, which describes one machine's output and so stays in that machine's state
directory (ADR-007); ADR-003 decided that this is a declared exception and not a
contradiction, and the Output Writer enforces the declaration.

**FR-4 and FR-15.** Claude Code distinguishes an entry file from a rules directory it
auto-loads; Codex and OpenCode load one entry file and nothing else, so every rule is
rendered into their `AGENTS.md`, which Antigravity reads as well, beside every rule as its
own file in `.agents/rules/` (ADR-011; `docs/PROVIDERS.md`, "Rules directories"). The
marking FR-15 describes is `core`, a visible property of the fragment rather than an
accident of where the file sits. It applies to rules only: no provider loads a Skill's or
a Subagent's body at session start, only its name and description (§3.1), so the marking
has no meaning for those kinds.

**FR-9, FR-26 and FR-27.** The machine-level instructions have a source of their own, a git
repository outside every provider directory, which is why ADR-003 treats machine-level
scope as the repository case with a different mapping rather than as a second mode. FR-9
exists because Pascal uses more than one AI CLI interactively, not only inside Agentflow
pods. Until AINST-57 the source was `~/.claude` itself; it moved so that a worktree of it
can be checked and tried like any repository's, and so that the manifest, which describes
one machine's output, stays on that machine (ADR-007). FR-26 lets each output directory be
moved, for a machine whose CLI keeps its directory elsewhere and for a scratch home a
change is tried out in, and follows a CLI's own variable only where a run showed it to
move the whole directory (`docs/PROVIDERS.md`, "Machine-level paths: convergence"). FR-27
keeps every root but the main checkout away from the live directories; a worktree checks
against them instead.

**FR-11, FR-16 and FR-21.** Codex and Antigravity turn a skill file into a slash command
(`docs/PROVIDERS.md`, "Codex: commands", "Antigravity: commands"), so a command fragment
reaches them through a skill: the skill of the same name, or a stand-in the compiler
writes from the command when there is none. The compiler warns when a skill of the same
name says something else, since those two then read the skill's wording (ADR-005).

**FR-12.** The two kinds do not share a shape: Skills converge on `.agents/skills/` for
three providers and need a Claude Code copy, while Subagents converge nowhere and are a
file per provider. The machine-level set is not the repository set with a prefix either:
Antigravity's global skills and Codex's personal subagent file (TOML, ADR-005 as amended)
have no counterpart in the repository mapping (`docs/PROVIDERS.md`, "Skills: convergence",
"Subagents: convergence", "Machine-level paths: convergence"). FR-12 once allowed the
machine-level paths with a MAY, while they rested on vendor documentation; every one of
them has since been run against a fixture at that path, and FR-9 puts machine scope in
scope, so they are held to the same MUST.

**FR-13, FR-17, FR-18 and FR-19.** A provider block is how a fragment carries fields only
one provider reads, such as Claude Code's `allowed-tools` or `disable-model-invocation`;
AINST-18 measured that most of the machine's own skills declare such fields. The tool
reads a block's top-level keys and never its values. A block cannot override the name,
which stays the file's base name (ADR-005), and a rule carries none because it reaches
every provider the same way.

**FR-20, FR-21 and FR-22** were decided in AINST-26 against Pascal's two priorities for
onboarding every project: every provider sees exactly what Claude Code sees, redundantly
where it has to be, and every project is onboarded the same way. They are built in
AINST-39, AINST-40 and AINST-41.

**FR-23 and FR-24** follow from the limits Codex and Antigravity put on how much of a rules
file they read (`docs/PROVIDERS.md`, "Codex: limits", "Antigravity: limits"): one file
cannot carry every rule to every provider (ADR-011). Codex's limit is raised where Codex is
configured, which no requirement on this tool can express; Antigravity's is met as far as
its budget allows by one file per rule. FR-24 gave a pod's Codex the rules a pod's Claude
Code kept, by reading Agentflow's `keep` list. It was retired in AINST-51, when AINST-46
decided that this tool and Agentflow name each other nowhere in what they ship, and
nothing had been configured to read its file. A repository that has one loses it on its
next compile, like any output the tool no longer produces.

**FR-25 and NFR-7** are the two of AINST-46's four safeguards against a generated file
edited by hand that belong to this tool: a rule telling every agent the files are compiled,
and `compile --check` in each managed repository's pipeline (ADR-012). The rule is core, so
an agent handed only the entry files still gets it. It tells an agent that cannot run the
tool to change no instructions at all, so no merge request carries a fragment whose
output is stale by design. A repository's own rules file of the same name is migrated
rather than replaced, which is FR-6 rather than a requirement of its own. NFR-7 is what
makes the pipeline a second place the tool runs besides Pascal's machines: it obtains
the tool at a pinned version, as a clone of its tag or as the package of a GitHub release
(ADR-012, ADR-014).

**FR-34** is the part of Codex's limit a repository can answer for itself. The tool cannot
know whether the limit is raised where a file is read, so by default it only notes the size.
A repository that must be read completely without that setting says so with
`requireCodexDefaultLimit` in `.agent-instructions/settings.json`, and its compile and its
`--check` fail from then on when the rules outgrow the default (ADR-011).

**FR-28 to FR-33** were decided in AINST-59 (ADR-013) and built in AINST-60. They
replace the links `envi-agent-sync` placed from a per-machine list. With them, one writer
fills every machine-level skill directory, and the list of packages is versioned with the
machine source.

- **The declaration** is `packages.json` at the top level of the source's authoring area.
  Each entry is an object whose `path` starts with `~/` and names a directory of skills.
  That directory is the package; for a repository following the convention it is the
  repository's `agent-skills/`.
- **What FR-31 refuses** falls into four groups:
  - **A malformed declaration.** The file is not that shape, an entry carries a key other
    than `path`, a path is absolute or lacks `~/`, or a path is declared twice.
  - **A misplaced package.** Its path is, holds or lies inside the machine source or a
    directory the run writes.
  - **An empty package.** It holds no skill, or it holds a `SKILL.md` at its top level,
    which is a single skill declared in place of its parent directory.
  - **A malformed skill.** Its `SKILL.md` is missing, its frontmatter has no
    `description`, its `name` differs from its directory's, its name breaks a fragment
    name's rules, or a symlink lies inside it.

  A `description` written as a block scalar (`>-` and indented lines) is present. A
  missing package refuses rather than being skipped, because skipping it would prune its
  skills on that machine without a word.
- **The copy changes nothing** (FR-28): `SKILL.md`'s frontmatter included, and with no
  provider blocks, since a package names no provider. A field one provider reads therefore
  reaches every provider of the copy, as it did through a link.
- **A command counts in FR-30** because Codex and Antigravity receive a command as a skill
  of its name (FR-21). Two skills of one package whose names fold to one count as well,
  since case and Unicode normalization are folded as for fragments.
- **FR-5 counts the packages as input** at the machine level. A package pulled between two
  compiles changes what the second one writes, while the authoring area stays as it was.
- **FR-33 leaves the update to the integrator**, and with it the trust boundary:
  which packages to trust, and what to review before one is updated (ADR-013).

**FR-8** is deliberately not scheduled. It needs its own decision on whether
cross-repository reuse is wanted at all, versus shared conventions copied and adapted by
hand per repository as today; whatever the answer, NFR-3 rules out this tool
synchronizing repositories itself (ADR-002).

The machine level's packages (FR-28 to FR-33) are not FR-8, for two reasons. A package is
a directory of finished skills, not a fragment, and only the machine level reads one
(ADR-002, as amended in AINST-59).

**FR-7** was deferred beside FR-8 and retired in AINST-51 with FR-24: it would have
written another tool's configuration from fragment tags.

## 5. Non-Functional Requirements

| ID | Requirement | Priority | Status | Traceability |
|---|---|---|---|---|
| NFR-1 | The tool MUST live in this dedicated repository, not in `envi`. | Must Have | Implemented | - |
| NFR-2 | A compiled and committed repository MUST need nothing from the tool at runtime. | Must Have | Implemented | UJ-03, ADR-006 |
| NFR-6 | The tool MUST be installed once per machine, outside every repository it operates on. | Must Have | Implemented | NFR-2 (split from it), ADR-006 |
| NFR-7 | A repository's pipeline MUST be able to run `compile --check` with the tool at a pinned version. | Must Have | Implemented | FR-5, ADR-004, ADR-006, ADR-012 |
| NFR-8 | A person who has nothing but Node.js and the public repository MUST be able to install and use a released version. | Must Have | Implemented | NFR-6, ADR-014 |
| NFR-3 | The tool MUST NOT synchronize repositories or worktrees behind git's back. | Must Have | Implemented | UJ-02, §1.1 |
| NFR-4 | Adding a fifth provider MUST NOT require a change to the authoring format, only a new output step. | Must Have | Approved | ADR-001, ADR-009 |
| NFR-5 | A compile MUST be fast enough to run interactively right after an edit, not only as a batch or CI step. | Must Have | Implemented | UJ-01, ADR-006 |

**NFR-1.** `envi` is scoped to shell and dotfiles bootstrapping, and is deliberately not a
place for project-instruction tooling.

**NFR-2 and NFR-6.** An Agentflow pod's disposable clone has no home directory and no
extra tooling, so it has to find the compiled output already committed. That is also why
the output is committed at all (§1.1). On a workstation the one installation is either the
package of a GitHub release (`README.md`, "Install") or a checkout of this repository, put on
the PATH by `npm link` or by adding its `bin/` directory (`CONTRIBUTING.md`).

**NFR-8** was added in AINST-62, when the tool was published (ADR-014). It is what keeps the
`README.md` honest: every step in it has to work on a machine that knows nothing of the
author's setup.

**NFR-4** is Approved rather than Implemented because it can only be shown by adding a
fifth provider. The design keeps the path open: a new provider is a new rendering and new
rows in the mappings (ADR-001, ADR-005), and a new provider block name (ADR-009).

## 6. Open Questions

To be resolved via ADRs before the architecture doc is written:

1. ~~The exact shape of the authoring area.~~ **Resolved, ADR-001**: fragment-per-file,
   provider-neutral directory, frontmatter with `tags`, `core`, and (ADR-005) `kind` and
   `description`. `kind` decides what the other two mean: ADR-005 holds the table of which
   kinds require, allow and refuse a `description`, and which refuse `core: true`. A
   fragment's name is not a field; it is the file's base name. The invoked kinds may also
   carry one pass-through block per provider (ADR-009, FR-13).
2. ~~Whether cross-repository fragment reuse (FR-8) belongs in the first version.~~
   **Resolved, ADR-002**: cut entirely for the first version.
3. ~~Whether machine-level scope (FR-9) is a natural extension of the repository case, or
   a distinct second mode.~~ **Resolved, ADR-003**: a natural extension. Its source is an
   ordinary git repository, `~/.claude` itself until AINST-57 moved it into one of its own,
   so the same compiler applies, only the output-path mapping changes.
4. ~~Whether a `--check`/dry-run mode belongs in the first version.~~ **Resolved,
   ADR-004**: yes, a lightweight flag. The tool generates no pipeline file for any
   repository; it documents one job that runs the flag, which each repository copies
   (ADR-012).
5. ~~Whether Claude Code itself also discovers `.agents/skills/`/`.agents/agents/`.~~
   **Resolved: no** (`docs/PROVIDERS.md`, "Claude Code: skills", "Claude Code:
   subagents").
6. ~~Whether OpenCode's documented discovery of `.claude/skills/` actually holds.~~
   **Resolved: yes** (`docs/PROVIDERS.md`, "OpenCode: skills", which also records why a
   first test said otherwise).
7. ~~Antigravity's true session-start auto-load behavior for `AGENTS.md`/`GEMINI.md`.~~
   **Resolved: both are loaded at session start** (`docs/PROVIDERS.md`, "Antigravity:
   entry file", which also records when that takes a workspace). Directly validates the
   fix already applied by hand to two repositories.
8. ~~Whether the machine-level skill, subagent and command paths, which FR-12 allowed the
   tool to write on vendor documentation alone, are the paths the CLIs actually read.~~
   **Resolved: all of them hold, and two were missing** (`docs/PROVIDERS.md`,
   "Machine-level paths"). Antigravity's global subagent directory is now written, and so,
   since AINST-23, is Codex's personal one, the one TOML artifact this tool renders
   (ADR-005, as amended). Since AINST-53 Antigravity's skills and subagents are written
   where agy itself keeps them now ("Antigravity: machine-level paths").
9. ~~How skills maintained in another repository reach every provider at the machine level,
   once `envi-agent-sync` no longer links them.~~ **Resolved, ADR-013**: the machine source
   declares them as packages, and the compile copies their skills like its own (FR-28 to
   FR-33).

## 7. Field Definitions

**ID**: `FR-nnn` for a functional requirement, `NFR-nnn` for a non-functional one. A new
number is the highest so far plus one; an ID is never reused, renumbered or deleted, because
ADRs, epics, tickets and code comments refer to it.

**Requirement**: one sentence naming its subject and the observable behaviour, with the
modal verb in upper case. The verbs mean exactly what BCP 14 (RFC 2119, RFC 8174) defines.

**Priority**, which is the projection of the modal verb; where the two disagree, the
sentence is right:

| Priority | Modal verb |
|---|---|
| Must Have | MUST, MUST NOT |
| Should Have | SHOULD, SHOULD NOT |
| Could Have | MAY |
| Won't Have | none; the row is plain negative prose |

**Status**:

| Status | Meaning |
|---|---|
| Draft | written, not agreed |
| Approved | agreed, not built |
| Implemented | in the product, and verifiable there |
| Deferred | agreed, deliberately not scheduled |
| Retired | was active, no longer holds, and the row says what replaced it |

**Traceability**: the user journeys (`UJ-nn`, the files in `docs/USER-JOURNEYS/`), ADRs
and requirements a row derives from or depends on, or `-` when there is none. "Split from"
names the requirement a row was cut out of when that one held two behaviours.
