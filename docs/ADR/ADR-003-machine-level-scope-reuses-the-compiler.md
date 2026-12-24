---
title: "ADR-003: Machine-level scope reuses the same compiler, not a distinct mode"
---

# ADR-003: Machine-level scope reuses the same compiler, not a distinct mode

**Status:** Accepted

**Date:** 2026-09-01, amended 2026-09-12 and 2026-09-25, rewritten in place 2026-10-13,
2026-10-14, 2026-10-15 and 2026-10-16, amended 2026-10-17 (see "What changed in the
revision" at the end)

**Requirements:** FR-9, FR-26, FR-27, FR-28, FR-32

---

## Context

The target CLIs keep global, machine-level instructions apart from their per-repository
ones, each in a directory of its own: Claude Code in `~/.claude`, Codex in `~/.codex`,
Antigravity in `~/.gemini`, OpenCode in `~/.config/opencode`, and Codex and OpenCode also
read skills from the shared `~/.agents`. Which files each one reads there is in
`docs/PROVIDERS.md`, under "Machine-level paths". When this decision was written, Codex's
file had not been found and OpenCode's documentation named `~/.claude/CLAUDE.md` as a
second file it read; the two amendments below record how each was settled.

Two questions follow, and this ADR answers both. Whether those instructions need a compiler
of their own, and where their source lives.

**The first answer put the source in `~/.claude` itself**, because an
authoring area there was one more directory in a place Pascal already kept under version
control. That was the only reason.
A source outside every provider directory was never considered, and two defects followed
from not considering it, both found while AINST-38 was being planned (2026-10-15):

- **A worktree of the source could neither compile nor check.** The CLI accepted exactly
  one machine root, `$HOME/.claude`, because the other providers' files were reached by
  stepping out of it. No change to the machine-level instructions could be reviewed
  together with what it compiled to, which is the review every repository gets.
- **The manifest travelled with every pull, and the output did not.** It lived in the
  source and was committed with it, while every file outside `~/.claude` is written per
  machine. After a pull on a second machine the manifest described the first machine's
  output, so a skill removed upstream was never pruned from the second machine's
  provider directories.

A provider directory is also the wrong thing to keep under version control at all. Codex,
Claude Code and Antigravity keep credentials in theirs, Claude Code and Codex hundreds of
megabytes of session data, and each needs its own list of what to commit and what to
ignore, per directory and per machine.

## Options Considered

### Whether the machine level needs its own compiler

| Option | New concepts needed | Codebase impact |
|---|---|---|
| Distinct machine-level mode, separate from repository compilation | A second compiler codepath | High: two things to maintain in parallel |
| Same repository-compilation mechanism, output paths reconfigured per target | "Where does provider X's output go for this target" | Low: repo mode already needs a miniature version of this (repo root vs. `.claude/rules/`) |

**Distinct machine-level mode.** Would treat the machine-level instructions as
fundamentally different from a project repository, needing their own logic for reading
fragments and writing output. Their source is an ordinary git repository either way, so
this duplicates work for no structural reason.

**Same mechanism, reconfigured output paths.** The repository case already produces
different physical locations per provider (repo root for `AGENTS.md` and `CLAUDE.md`,
`.claude/rules/` for the non-core rule fragments, per ADR-001). Extending that same "where
does this provider's output go" mapping to each CLI's global directory is an incremental
generalization, not a new mechanism.

### Where the source lives

| Option | Outcome |
|---|---|
| The source in `~/.claude`, the other providers reached from it (2026-09-01 to 2026-10-15) | Rejected in the 2026-10-16 revision |
| A git repository per provider directory | Rejected |
| A wrapper compiling a worktree through a scratch `HOME` whose `.claude` links to the worktree | Rejected |
| A repository-only compile mode inside `~/.claude` | Rejected |
| No worktrees for the machine-level instructions | Rejected |
| **A repository of its own, every provider directory an output** | Chosen |

**The source in `~/.claude`.** What this ADR decided until the 2026-10-16 revision: the
authoring area and the manifest at the root of `~/.claude`, Claude
Code's files written inside it and every other provider's named relative to it with a
`..` segment. It cost nothing to set up and produced the two defects above, and it kept
a directory in which a CLI also stores credentials and session data under version control.

**A git repository per provider directory.** Would version what each directory holds as
compiled. Rejected: three of them hold credentials and two hold hundreds of megabytes of
session data, each would need an allowlist per directory and per machine, and rolling one
directory back desynchronizes it from the other four and from the manifest.

**A wrapper through a scratch home with a linked `.claude`.** Would let a worktree compile
by running the tool under a scratch `HOME` whose `.claude` is a symlink to the worktree.
Rejected: it works only because the guard compared paths without resolving symlinks, which
is a hole rather than a design, and it keeps every other defect of the source in
`~/.claude`.

**A repository-only compile mode inside `~/.claude`.** Would let a worktree compile what
lies inside it and skip the rest. Rejected: a third mapping beside the two this ADR names,
and still no review of what the other four directories receive, and still a manifest in
the source.

**No worktrees.** Would leave every change to the machine-level instructions to be made
and compiled in the one live checkout. Rejected: it gives up exactly the review the first
defect is about, and every repository Pascal works in uses a worktree per ticket.

**A repository of its own.** The authoring area moves into a repository outside every
provider directory, cloned on each machine, and
every provider directory becomes an output, Claude Code's included. Chosen: a worktree of
it is an ordinary checkout, no provider directory is a repository, and the per-machine
state can live per machine.

## Decision

**Machine-level compilation reuses the exact same compiler as the repository case**,
pointed at the machine source with its per-provider output-path mapping reconfigured to
each CLI's own global location instead of a repository-root location. No separate mode,
codepath, or fragment format is introduced for this case.

**The machine source is a repository of its own, outside every provider directory**, with
the authoring area at its root. Nothing is generated inside it: every file a machine-level
compile writes lies in a provider directory, Claude Code's included, and the manifest lies
in a directory of its own (ADR-007, as amended in AINST-57).

The output shape is the one ADR-001 defines for a repository, with only the paths changed:
`core` fragments become `~/.claude/CLAUDE.md`'s body, the rest become
`~/.claude/rules/*.md`, and OpenCode's, Antigravity's and Codex's global entry files
(`~/.config/opencode/AGENTS.md`, `~/.gemini/GEMINI.md`, `~/.codex/AGENTS.md`) each hold
every rule inline, regenerated independently from the same fragments on every run.
Antigravity, which has a global rules directory as well (`docs/PROVIDERS.md`, "Antigravity:
machine-level paths"), also gets every rule as its own file in `~/.gemini/config/rules/`,
the machine-level twin of the `.agents/rules/` ADR-011 renders into a repository. Nothing
links one of those files to another, at the machine level or in a repository.

Antigravity reads further global entry files beside `~/.gemini/GEMINI.md`:
`~/.gemini/AGENTS.md`, `~/.gemini/config/GEMINI.md` and `~/.gemini/config/AGENTS.md`
(`docs/PROVIDERS.md`, "Antigravity: machine-level paths"). **The mapping writes none of
them**: one global file already reaches Antigravity, and writing the rules into
all four would hand it every rule four times. **Onboarding refuses each while it holds
content**, the stance the first amendment takes on the other providers' global files and
ADR-008 on a second entry file in a repository, for the cause ADR-008 gives for
`GEMINI.md`: what such a file says reaches Antigravity beside the compiled rules, and
whether it duplicates, extends or contradicts them is a judgement this tool does not make.
A symlink or a directory there is refused as at a destination. **An empty one is left
where it is rather than claimed**, which is where these files differ from the
destinations: no compile produces them, so a claim would only have the first compile
prune a file nothing replaces. Like every refusal of `init`, this is a check made once at
onboarding; a compile does not look for such a file appearing later.

### Every provider directory is found through a variable (FR-26)

**A machine-level path is named relative to a home directory**, `.claude/rules/git.md` or
`.codex/AGENTS.md`, and its first segments name the provider directory it lies in. That
prefix is the directory's default location and the only thing the compilers and the
manifest know. Where the directory is on a given machine is resolved per run:

| Directory | This tool's variable | Then the CLI's own ("Machine-level paths: convergence") | Default |
|---|---|---|---|
| Claude Code's | `AGENT_INSTRUCTIONS_CLAUDE_DIR` | `CLAUDE_CONFIG_DIR` | `~/.claude` |
| Codex's | `AGENT_INSTRUCTIONS_CODEX_DIR` | `CODEX_HOME` | `~/.codex` |
| Antigravity's | `AGENT_INSTRUCTIONS_ANTIGRAVITY_DIR` | none | `~/.gemini` |
| OpenCode's | `AGENT_INSTRUCTIONS_OPENCODE_DIR` | `OPENCODE_CONFIG_DIR`, then `XDG_CONFIG_HOME` | `~/.config/opencode` |
| The shared skills directory | `AGENT_INSTRUCTIONS_AGENTS_DIR` | none | `~/.agents` |
| The machine manifest's | `AGENT_INSTRUCTIONS_STATE_DIR` | `XDG_STATE_HOME` | `~/.local/state/agent-instructions` |

A CLI's own variable is followed only where a run showed it to move the whole directory
the tool writes into (`docs/PROVIDERS.md`, "Machine-level paths: convergence"), so one
setting moves the directory for the CLI and for this tool at once. The variables are set
per machine in its shell environment; the tool names no particular way of setting them.
An empty one counts as unset and a relative one is refused, since either would otherwise
move a directory to wherever the command happened to run.

### Only the configured main checkout writes the live directories (FR-27)

**`AGENT_INSTRUCTIONS_MACHINE_ROOT` names the machine source's main checkout, and it has no
default.** A run from that root writes wherever the variables point. A run from any other
root, a worktree above all, may write only where no directory it writes is, holds or lies
inside a live one, and is refused otherwise with a message naming every variable involved.
**Live means every place a CLI reads its directory from in an ordinary environment of this
machine**: the default, under `HOME` and under the account's own home alike, and each of
its own variables that is set, not only the one this run resolved, so a variable pointing one provider's output at another's live directory is
refused as surely as the default. What is left is a scratch home, into which a worktree
compiles with every directory variable pointed there, which is how a PO review tries a
change without touching the machine. `compile --check --machine` runs from any root and
diffs against the directories as resolved, so a worktree shows what its merge would change
on this machine.

Worktrees exist for the machine source only. **No provider directory is a git repository**,
and rollback is a revert in the source followed by `compile --machine` from the main
checkout, which restores all four providers consistently, pruning included.

A run refuses, before anything is written, a root that is a provider directory or the
manifest's, lies inside one or holds one, which is also how the shape before this revision,
`~/.claude` as its own source, is turned away with a pointer to this one; two directories
that are one or lie one inside the other; and, as for every target, a directory on the way
to a destination that is a symlink. Without `--machine`, a provider directory or the
configured machine source is refused as a repository.

### Onboarding reads Claude Code's directory

**`init --machine <root>` migrates Claude Code's directory into a new root**: its entry
file, `rules/`, `skills/`, `commands/` and `agents/`, the same set a repository's `.claude/`
gives up (ADR-008). The fragments go into the root, and the manifest claims every file
read, so the first compile replaces each in place instead of refusing it, plus the other
providers' global files where they exist and hold nothing. It refuses where this machine
already has a manifest, which would otherwise be overwritten and forget every file it
lists.

A second machine clones a source that is onboarded already, and its first compile refuses
the hand-written files still in its provider directories, which no manifest of that
machine lists. Moving those aside is a step of that machine's switch to the new shape,
not of the tool.

## Amended 2026-09-12 (AINST-9), when the mapping was built

Three things this decision left to the implementing ticket, settled and recorded here
rather than only in code.

### The OpenCode overlap does not exist, so both files are written

This ADR recorded, from vendor documentation, that OpenCode reads
`~/.config/opencode/AGENTS.md` *and, separately*, `~/.claude/CLAUDE.md`, and asked
whether generating both hands it the `core` content twice.

Run directly instead, it never reads both (`docs/PROVIDERS.md`, "OpenCode: machine-level
paths"). The machine level behaves like the repository level, and there is no overlap to
accept or avoid.

**So both files are written, unconditionally.** `~/.claude/CLAUDE.md` is Claude Code's
entry file and `~/.config/opencode/AGENTS.md` is OpenCode's, and each is written because
its own provider reads it, whatever another provider does. Leaving OpenCode's out would
have been a workaround for a problem the documentation invented, and it would leave
OpenCode with no machine-level rules of its own. Nor does the tool count on another file
standing in for it where it has been removed: the next compile writes it again.

This is also why the question was worth settling by experiment rather than by preference.
Both candidate answers were defensible against the documented behaviour; only one of them
is correct against the actual behaviour, and it is the one that needed no compromise.

### Two destinations lie outside the target root, reached by declaring them

`~/.config/opencode/AGENTS.md` and `~/.gemini/GEMINI.md` are not inside `~/.claude`, and
the Output Writer refused a path that escapes its target, in one function
(`isTargetRelativePath`, `src/output-writer.ts`), because manifest entries drive deletions
and an escaping entry would let a corrupted manifest remove anything on the machine.

**A target now declares the closed set of paths it may write outside its root**
(`externalOutputPaths`, `src/target.ts`), and ownership is "inside the root, or one of
those". A repository declares none, so nothing about it changes. The alternative shapes
were considered and rejected: relaxing the check into "any path" gives up the guarantee
entirely, and a second manifest beside each external file puts this tool's tracking state
into directories it does not own, in a place no `git diff` of the source would ever
show.

**The two paths were recorded relative to the root, with a `..` segment**, never absolute,
because the manifest was committed to the source, which is cloned on three machines
whose `$HOME` differs. The 2026-10-16 revision replaced both halves of that: every path is
now named relative to a home directory by the provider directory it lies in, and the
manifest is per machine (the Decision above; ADR-007, as amended in AINST-57). The closed,
declared set stands, and covers Claude Code's files as well now that none lie inside the
root.

### The machine target is one path, and both flags are checked against it

The mapping stepped out of the root for two of its four destinations, so the directory
holding the root received `.gemini/GEMINI.md` and `.config/opencode/AGENTS.md`: the one
part of the mapping a person cannot see in the path they typed. **So the root was compared
against `~/.claude` itself.** Comparing its name was tried first and had a hole big enough
to matter: `.claude` is also Claude Code's own per-project directory, so every repository
has one, and `--machine <repo>/.claude` passed a name check and then wrote inside that
repository. The reverse was refused by the same check, a command without the flag on
`~/.claude`, and behind both sat the manifest's own `scope` field (ADR-007).

**Superseded in the 2026-10-16 revision.** No destination is reached by stepping out of
the root any more, so nothing ties the root to one path: it is compared with every
directory a run writes and refused where it is, holds or lies inside one, and the root
allowed to write the live directories is the one `AGENT_INSTRUCTIONS_MACHINE_ROOT` names
(the Decision above). The lesson of the name check carried over: a path is compared as the
filesystem sees it, never by a part of its spelling.

### Onboarding refuses an existing global file that holds content

Every destination exists already on a real machine, hand-written, and listed in no
manifest, which is precisely what the write-side guard refuses (FR-6, ADR-007). `init`
gains the machine scope and seeds the manifest the same way it does for a repository.

For the two files outside the root it takes the stance ADR-008 already takes on a second
entry file in a repository: **a file holding content is refused and named**, because
whether it duplicates, extends or contradicts `CLAUDE.md` is a judgement this tool does
not make; an empty one is claimed, since filling it loses nothing.

## Amended 2026-09-25 (AINST-25): Codex's global file exists, and the mapping writes it

The open sub-question this decision had left, whether Codex keeps a global instructions
file at all, was answered by the method AINST-19 established, in the verification round
AINST-21 and AINST-23 needed anyway: Codex reads `~/.codex/AGENTS.md`
at session start (`docs/PROVIDERS.md`, "Codex: machine-level paths"). "No global
convention confirmed" had been a statement about the evidence gathered, not about the CLI,
and the evidence had never included a run.

**So the machine mapping writes every rule inline into `~/.codex/AGENTS.md`**, rendered
independently from the same body as OpenCode's and Antigravity's global files, and all
four providers receive the machine's rules. It is a third external file declared the
same way as the first two, and `init --machine` treats it the way it treats them: an
empty file is claimed, one holding content is refused and named. One holding a
single newline counts as empty.

The same round settled the one machine-level command path that was missing for the same
reason: OpenCode reads a global commands directory, `~/.config/opencode/commands/`
("OpenCode: machine-level paths"), so a command fragment now reaches OpenCode at machine
level as it does in a repository (FR-12). With that, the two mappings differ only where a
provider does: Codex reads a subagent file at machine level and none in a repository
("Codex: machine-level paths", "Codex: subagents").

## Amended 2026-10-17 (AINST-59): packages, an input only the machine target has

ADR-013 decides that the machine source declares packages, which are other repositories'
directories of finished skills, and that `compile --machine` copies their skills into the
machine-level skill directories beside the source's own. Built in AINST-60.

**The compiler this ADR decides is unchanged.** The Fragment Loader, both compilers and
the Output Writer serve both scopes as before. What the machine target gains is one input
and one component a repository has not: the declaration in its authoring area, and the
Package Reader that reads it and hands copies to the Output Writer (`docs/ARCHITECTURE.md`
§3). Nothing in a package is compiled, so "no separate codepath" still holds for what is
compiled. It no longer holds for everything a machine-level run reads. That is the same
kind of difference as the mapping rows only the machine level has.

One Consequence below changes with it. A worktree of the machine source compiled without
`--machine` is compiled as a repository only while its source declares no packages. Once
it declares some, that run is refused, since a repository reads no package (FR-32).

## Consequences

- One compiler implementation serves both scopes; the only new concept is a
  per-target output-path mapping, which the repository case already needs in miniature.
- Machine-level Codex support shipped with the others once its global file was run
  rather than looked up: `~/.codex/AGENTS.md` for rules since AINST-25, and
  `~/.codex/agents/<name>.toml` for subagents since AINST-23.
- The source is shared across machines by pulling it, and a pull alone changes no
  provider directory: every one of them, Claude Code's included, is regenerated per machine
  by running `compile --machine` from the main checkout there. Since the manifest is per
  machine too, that compile prunes on each machine what was removed upstream.
- A change to the machine-level instructions is reviewed like a repository's: its
  worktree runs `compile --check --machine` against the live directories, and compiles only
  into a scratch home.
- No provider directory is a repository, so credentials and session data are never one
  `git add` away, and a rollback is a revert in the source and a compile, for all four
  providers at once.
- A variable moved between two compiles makes the manifest refuse the next one until the
  variable is set back or the files are moved with it (ADR-007, as amended in AINST-57).
- A live compile needs `AGENT_INSTRUCTIONS_MACHINE_ROOT` set on every machine, which has
  no default and is one more line of each machine's setup.
- Only the configured root is recognized as the machine source. A worktree of it compiled
  without `--machine` is compiled as a repository: nothing is pruned, since nothing there
  is listed, and the files it writes show in `git status`. A source that declares
  packages is refused that way instead (FR-32, the 2026-10-17 amendment).
- A machine onboarded before the 2026-10-16 revision, with its source in `~/.claude`, is
  onboarded again by moving its authoring area into a new source and the files its old
  manifest lists aside, which the next compile writes again; the old shape is refused with
  a pointer to the new one, and nothing reads the old manifest.

## What changed in the revision

**Rewritten in place 2026-10-13, in AINST-52.** The decision is unchanged; the reason the
first amendment gave for writing both of OpenCode's candidate files no longer held. It
rested on a fallback: up to `opencode 1.15.4`, OpenCode read `~/.claude/CLAUDE.md` when
`~/.config/opencode/AGENTS.md` was absent, and the amendment counted that as a safety net
worth keeping, the `core` rules at least where OpenCode's own file had gone missing.
`opencode 2.x` reads its own file alone (`docs/PROVIDERS.md`, eighth round,
`opencode 2.0.25`), so the safety net is gone, and both files are written for the reason
that was always sufficient: each is its own provider's. The Context's OpenCode bullet and
that amendment now say so. In the same pass the Decision stopped describing OpenCode's
and Antigravity's global files as those of providers without a rules directory, which the
sixth round found Antigravity not to be (ADR-011), and names `~/.gemini/config/rules/`,
which the Consequences now count among the destinations outside `~/.claude`. The counts
of destinations in the two amendments are those of their dates, before Codex's file
(AINST-25) and Antigravity's global rules directory (AINST-44); the Consequences list the
current set.

**Rewritten in place 2026-10-14, in AINST-53.** The eighth round found Antigravity
reading three global entry files besides `~/.gemini/GEMINI.md`, which the mapping did not
write and `init --machine` neither claimed nor refused, so content in one of them would
have reached Antigravity beside the compiled rules with nothing showing it. The Decision
now says the mapping writes none of them, and that onboarding refuses each while it holds
content and leaves an empty one alone. The same ticket moved Antigravity's machine-level
skills and subagents from `~/.gemini/antigravity-cli/` to `~/.gemini/config/`, where agy's
own first-start migration puts them; this ADR names no skill or subagent path, so the
move is recorded in `docs/REQUIREMENTS.md` §4.1 rather than here.

**Rewritten in place 2026-10-15, in AINST-55.** The decision is unchanged; the provider
behaviour it rests on is now cited rather than restated. The Context's list of each CLI's
global file, with the OpenCode versions its fallback changed at, became one paragraph
naming the four files and citing the `docs/PROVIDERS.md` section of each, and the two
amendments keep their decisions and cite the sections that hold the evidence instead of
retelling how each run was made. The OpenCode amendment no longer says what OpenCode does
with its own file missing, which has changed once already and is not what the decision
rests on: each file is written because it is its own provider's. The Decision's paragraph
on Antigravity's further entry files cites its section rather than the round that found
them. The notes above are left as written.

**Rewritten in place 2026-10-16, in AINST-57.** The compiler decision is unchanged; the
source moved, on Pascal's decision of 2026-10-15. The Context now says why the source was
in `~/.claude` (it already was a git working copy) and the two defects that followed, and
Options Considered keeps that shape beside every option rejected with it: a repository per
provider directory, a wrapper through a linked scratch `.claude`, a repository-only mode
inside `~/.claude`, and no worktrees. The Decision gained the source as a repository of its
own, the variables every provider directory is found through (FR-26), the configured main
checkout as the only root that writes the live directories (FR-27), and onboarding from
Claude Code's directory; the open Codex sub-question, settled by the 2026-09-25 amendment,
left the Decision. The 2026-09-12 amendment's two passages on reaching destinations from
`~/.claude`, the `..` entries and the one machine path, now say what they decided then and
what replaced it. The Consequences were rewritten for a source shared by pulling and
outputs regenerated per machine. The notes above are left as written.

**Amended 2026-10-17, in AINST-59.** The amendment before the Consequences records that
the machine target gains one input and one component a repository has not: the packages
its source declares, and the reader that copies their skills (ADR-013). The compiler is
unchanged. The Consequence on a worktree compiled without `--machine` gained the case of a
source that declares packages. The notes above are left as written.
