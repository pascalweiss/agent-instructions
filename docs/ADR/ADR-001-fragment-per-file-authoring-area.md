---
title: "ADR-001: Fragment-per-file authoring area"
---

# ADR-001: Fragment-per-file authoring area

**Status:** Accepted

**Date:** 2026-09-01, revised 2026-09-03, corrected 2026-09-04, 2026-09-12, 2026-10-03
and 2026-10-13, rewritten in place 2026-10-15 (see "What changed in the revision" at the
end)

**Requirements:** FR-1, FR-2, FR-3, FR-4, FR-15

---

## Context

FR-1 requires one authoring area, not tied to any single CLI's native format. FR-2
requires the compiler to produce Claude's, Codex's, Antigravity's and OpenCode's native
files from that one area. FR-3 requires those files to be substantively identical, and
FR-4 (with FR-15, split from it in AINST-27) requires that where a provider distinguishes
an entry file from a directory of rule files, the authoring area says which content
belongs in the entry file.

Prior art already exists and already works for one part of this: `.claude/rules/*.md`, a
topic-per-file convention Claude Code auto-loads on its own, with no reference from
`CLAUDE.md` needed. Several repositories already use it, so the shape is
proven, only the provider-neutral generalization is missing.

The providers split into two shapes, which is what this decision is built on. Claude Code
and Antigravity load an entry file plus a rules directory, Codex and OpenCode an entry
file only; Codex, Antigravity and OpenCode all read `AGENTS.md`, and Claude Code reads its
own `CLAUDE.md` instead. What each provider reads is in `docs/PROVIDERS.md`, under "Entry
files" and "Rules directories". This decision renders Claude Code's rules directory and
the one `AGENTS.md` the other three share; Antigravity's directory is ADR-011's, which
also accepts that Antigravity keeps reading `AGENTS.md` beside it.

## Options Considered

### The authoring area's shape

| Option | Fits a per-fragment placement choice | Reuses proven `.claude/rules/` shape | Git-diff friendliness |
|---|---|---|---|
| Single large authoring file | Poorly, needs section markers | No | Poor, merge conflicts on unrelated edits |
| Fragment-per-file with frontmatter | Directly | Yes | Good, one topic per file |
| Structured manifest referencing separate content files | Directly, but more machinery | No | Good, but adds an indirection layer for no clear benefit at this scale |

**Single large authoring file.** One file holding every convention, sectioned by
heading. Simple to start, but any per-fragment property would need ad hoc markers inside
the file rather than a first-class field, and any two unrelated edits collide in the
same file's diff and merge history.

**Fragment-per-file with frontmatter.** One markdown file per topic, YAML frontmatter
carrying `tags: []` and `core: true|false` (default `false`). Directly mirrors
`.claude/rules/*.md`, which already works and is already familiar. Tags and the core
flag are first-class, visible per file, not buried in prose.

**Structured manifest referencing separate content files.** A single index file listing
fragments and their metadata, pointing at separate content files. Adds an indirection
layer (the manifest can drift from the files it lists) without solving anything the
frontmatter approach does not already solve directly.

### How the output reaches the providers

| Option | Claude sees each rule once | The other three see every rule | Per-provider native shape |
|---|---|---|---|
| One shared `AGENTS.md`, `CLAUDE.md` a symlink onto it, some fragments inlined and the rest written to `.claude/rules/` and referenced by a pointer line | No: Claude auto-loads the rules files and is then also handed a list of pointers to them | No: a fragment behind a pointer reaches them only if the model decides to open it | No: one file shape imposed on all four |
| Each provider's own full native structure, rendered independently from the same fragments | Yes | Yes | Yes |

**One shared file with a symlink** was this ADR's original decision. It treated
`AGENTS.md` as "the one file every CLI reads" and made `CLAUDE.md` a symlink onto it. To
keep that shared file short, each fragment carried a `deterministic` flag choosing
between being inlined and being written to `.claude/rules/` with a pointer line. Two
things were wrong with it, both visible only once Claude Code's actual loading behavior
was verified. First, Claude auto-loads every `.claude/rules/` file in full, so through
the symlink it received a list of pointers to files already in its context, an
instruction to go and read what it had already read. Second, the flag made the
providers' contexts differ by design (Claude saw everything, the other three saw only
the inlined subset), which is exactly what FR-3 forbids. The flag was an artifact of the
shared file, not a property of the content.

**Per-provider native structure** renders what each CLI is built to load: Claude Code
gets an entry file plus a rules directory, the other three get one entry file holding
everything. Every rule reaches every provider at session start, and no provider is
handed the same content twice. The price is that the shared content is written into
more than one generated file in the same repository. Since every one of those files is
generated from the same fragments and never hand-edited, that duplication lives in
generated output only, the same way a `kind: skill` fragment already has to be written
to two places for Claude Code and the `.agents/` providers (ADR-005).

## Decision

**Fragment-per-file, one topic per file**, in a provider-neutral directory at the
repository root (named in ADR-007). Each file carries YAML frontmatter with `tags: []`,
`core: true|false` (default `false`), `kind` (ADR-005), and `description` (ADR-005, which
also states for which kinds it is required, optional and refused). A skill, command or
subagent fragment may also carry one pass-through block per provider (ADR-009); a rule
may not. A fragment's name is not a frontmatter field: it comes from the file's base name,
which is what the output path and the uniqueness check are derived from.

`core` is a placement choice for Claude Code alone, the one provider whose output has
somewhere to place things: it says whether a `kind: rule` fragment belongs in Claude
Code's entry file or in its rules directory. Antigravity's rules directory takes every
rule (ADR-011), so there is nothing for `core` to decide there. It never decides whether
a fragment reaches a provider; every `kind: rule` fragment reaches every provider.

Compilation of `kind: rule` fragments, repository case:

- `CLAUDE.md` is a generated, ordinary file holding the bodies of every `core: true`
  fragment, in the authoring area's stable order.
- Every `core: false` fragment is written as `.claude/rules/<fragment-name>.md`, its
  body unchanged. Claude Code auto-loads these on its own (`docs/PROVIDERS.md`, "Claude
  Code: rules directory"), so `CLAUDE.md` neither mentions nor links them.
- `AGENTS.md` holds the bodies of every `kind: rule` fragment inline, `core` fragments
  first in the same order as `CLAUDE.md`, then the rest in the same order as the rules
  directory. Codex and OpenCode have no rules directory to load, so the entry file is
  the whole of what they see. Antigravity reads it as well, beside every rule as its own
  file in `.agents/rules/` (ADR-011).
- No symlink is produced. No pointer lines are produced. No `GEMINI.md` is produced:
  Antigravity reads `AGENTS.md` at the workspace root (`docs/PROVIDERS.md`, "Antigravity:
  entry file"), so a `GEMINI.md` beside it would hand that one provider the same rules a
  second time. This is the repository case only. At the machine level, where no
  `AGENTS.md` this tool writes lies where Antigravity reads one, ADR-003 does produce
  `~/.gemini/GEMINI.md`, one of Antigravity's global entry files ("Antigravity:
  machine-level paths"), for exactly that reason.

```mermaid
flowchart TD
  F["kind: rule fragment"] --> Q{"core: true?"}
  Q -->|"yes"| C["CLAUDE.md body"]
  Q -->|"no (default)"| R[".claude/rules/&lt;name&gt;.md"]
  F --> A["AGENTS.md body\n(every rule, core first)"]
  F --> AR[".agents/rules/&lt;name&gt;.md\n(every rule, ADR-011)"]

  C --> Claude["Claude Code\nentry file + rules directory,\nall loaded at session start"]
  R --> Claude
  A --> Others["Codex, OpenCode\nentry file only,\nloaded at session start"]
  A --> Agy["Antigravity\nentry file + rules directory,\nwithin its limits (ADR-011)"]
  AR --> Agy

  style Claude fill:#eaf3ee,stroke:#2f7a6e,stroke-width:2px
  style Others fill:#eaf3ee,stroke:#2f7a6e,stroke-width:2px
  style Agy fill:#eaf3ee,stroke:#2f7a6e,stroke-width:2px
```

## Consequences

- Claude's existing `.claude/rules/` auto-load keeps working exactly as it does today;
  nothing about this design changes that mechanism, only feeds it.
- Every rule reaches every provider, and Claude Code, Codex and OpenCode each see it
  exactly once, Claude Code because under its default setting it reads no `AGENTS.md`
  beside a `CLAUDE.md` (`docs/PROVIDERS.md`, "Claude Code: entry file"). FR-3 holds by
  construction rather than by an author setting a flag correctly. ADR-011 qualifies this
  for the two providers with read limits: Codex needs its limit raised where it is
  configured, and Antigravity, which reads `AGENTS.md` beside its rules directory, sees
  the part of it within its per-file limit twice and gets a rule beyond its always-on
  budget as a path to open ("Antigravity: limits").
- Git diffs of the authoring area stay small and topic-scoped, matching the pattern
  already proven across the repositories that use `.claude/rules/` today. Diffs of the
  generated output are larger than the source diff, since a `core` fragment appears in
  both `CLAUDE.md` and `AGENTS.md`; that is the cost of the second option above, accepted
  knowingly.
- The compiler must render two output shapes (entry file plus rules directory, and
  entry file only), which is the one piece of real complexity this decision introduces.
  ADR-011 adds a third for Antigravity's rules directory, and a fifth provider is
  another rendering of the same fragments, not a change to the format (NFR-4).
- The one lever an author has for a provider's context size is the same lever they have
  today: how much they write. Claude Code's path-scoped rules (`paths:` frontmatter) and
  Codex's nested `AGENTS.override.md` walk (`docs/PROVIDERS.md`, "Claude Code: rules
  directory", "Codex: entry file") are both richer mechanisms than this format uses. Left
  as a possible additive extension later; nothing here blocks adding it.
- `core: true` has no meaning for a `kind: skill`, `kind: command` or `kind: subagent`
  fragment and is refused there (ADR-005): no provider loads one of those fragments'
  bodies at session start, only its name and description, so there is no entry file for
  the body to be placed in. `core: false` on such a fragment asks for nothing and loads,
  which is why the refusal names the value rather than the field.

## What changed in the revision

Written 2026-09-01 with the shared-file-plus-symlink output and a `deterministic` flag;
revised 2026-09-03, before any compiler code existed, to the per-provider output above,
with `core` replacing `deterministic`. The rejected shape is kept in "Options
Considered" so the reasoning survives the rewrite. `docs/PROVIDERS.md` already recorded
the loading behavior that made the revision necessary; this ADR simply had not drawn
the conclusion.

**Corrected 2026-09-04, during T3 (AINST-5).** The decision is unchanged; one of the two
reasons given for it was wrong. "No `GEMINI.md` is produced" was justified partly by
"only the plain `gemini` provider would need it, which no repository this tool targets
runs today", which reads as though `GEMINI.md` belonged to the retired Gemini CLI that
Antigravity replaced. It does not: Antigravity is a Go rewrite of that CLI, kept its
`~/.gemini/` home, and reads `GEMINI.md` itself today (`docs/PROVIDERS.md`). The real
reason is the first half of that sentence, that Antigravity already reads `AGENTS.md` in
a workspace, so a second file would only duplicate it. Left as written, the wording also
made ADR-003's `~/.gemini/GEMINI.md` at the machine level look like a contradiction of
this ADR rather than the same reasoning applied where Antigravity has no global
`AGENTS.md`.

**Corrected 2026-09-12, after T8 (AINST-10), in AINST-16.** The decision is unchanged;
the field list was incomplete and one consequence was stated too strongly. `description`
was added to the format by AINST-10 and is now named in the Decision, which enumerates the
fields closed and would otherwise send an author to write a `kind: skill` fragment the
loader refuses. ADR-005 holds the per-kind detail, since which kinds require, allow and
refuse the field follows from how each provider invokes them, which is ADR-005's subject
rather than this one's.

The consequence about `core` said it "is refused there" for the three non-rule kinds, where
only `core: true` is: `core: false` asks for nothing and loads. It also said "no provider
loads those at session start", which `docs/PROVIDERS.md` is deliberately more careful
about. A Skill's and a Subagent's name and description *are* loaded at session start on
every provider tested, and only the body is not. That imprecision is what made the new
`description` field look like a contradiction of this ADR, since the description is exactly
the part that does reach a session, so both have been tightened rather than left to be
re-derived by the next reader. The same two imprecisions had been repeated in four further
passages, which were found by searching for the claim rather than by working through this
ADR alone, and tightened with it: `docs/REQUIREMENTS.md` §1 and FR-4,
`docs/ARCHITECTURE.md`'s second guiding principle, and the Skills/Commands/Subagents epic's
own summary.

The Decision also now says plainly that a fragment's name is not a frontmatter field.
AINST-10's acceptance criterion asked for a required `name` on a Subagent fragment, which
would have been a second source for something this ADR already derives from the file's base
name; the alternative and why it was rejected are recorded in ADR-005.

**Extended 2026-09-25, in AINST-21.** The Decision's field list is closed, so it now names
the provider blocks ADR-009 adds, and that a rule cannot carry one. Nothing else changed.

**Corrected 2026-10-03, in AINST-45.** The decision is unchanged; a fact in the Context
stopped being true. Claude Code reads `AGENTS.md` since `2.1.277`, where the Context said
it did not read it at all. It reads it only as a fallback, when no `CLAUDE.md`,
`.claude/CLAUDE.md` or `CLAUDE.local.md` exists, so a compiled repository, which always
has a `CLAUDE.md`, still reaches Claude Code through `CLAUDE.md` and `.claude/rules/` alone
(`docs/PROVIDERS.md`, seventh round). The two shapes this ADR renders for therefore still
hold, and the reason for keeping them was never that Claude ignores `AGENTS.md` but that
it has a rules directory the other three lack. Letting Claude Code read `AGENTS.md`
instead would lose that split and load every rule twice, since `.claude/rules/` keeps
loading beside the fallback. The same sentence was corrected in `docs/REQUIREMENTS.md` §3.

**Corrected 2026-10-13, in AINST-52.** The decision is unchanged; two facts in the Context
no longer held. OpenCode falls back to `CLAUDE.md` where `AGENTS.md` is absent only up to
`opencode 1.15.4`; `opencode 2.x` reads `AGENTS.md` alone (`docs/PROVIDERS.md`, eighth
round). And Antigravity has an auto-loaded rules directory, `.agents/rules/`, found in the
sixth round and rendered into since ADR-011, where the Context said none of the three
had one. The correction of 2026-10-03 above repeats that second claim ("a rules directory
the other three lack"), which was already untrue for Antigravity when it was written; the
split it defends holds between Claude Code on one side and Codex and OpenCode on the
other. The Context, the Decision's paragraph on `core` and its `AGENTS.md` bullet, the
diagram and two Consequences now say so and name ADR-011 where Antigravity's own output
belongs; Options Considered is left as the options were argued. The same claim was
corrected wherever it was repeated, found by searching for it: `docs/REQUIREMENTS.md` §1
(prose and diagram), §2.1, §3 and the note on FR-4 and FR-15, ADR-003's Decision, UJ-03,
and the module comment of `src/rule-compiler.ts`. Corrected on the way: the reason given
for `~/.gemini/GEMINI.md` at the machine level said Antigravity has no global
`AGENTS.md` to read, where the eighth round found it reading `~/.gemini/AGENTS.md` and
`~/.gemini/config/AGENTS.md`; neither is a file this tool writes, so the conclusion
stands.

**Rewritten in place 2026-10-15, in AINST-55.** The decision is unchanged; the provider
behaviour it rests on is now cited rather than restated. The Context named the CLI versions
at which Claude Code's and OpenCode's handling of `AGENTS.md` and `CLAUDE.md` changed, and
both changes had to be corrected here (2026-10-03, 2026-10-13) although neither moved the
decision. It now states the two shapes the providers split into and cites the
`docs/PROVIDERS.md` sections of each provider's entry file and rules directory, so the next
such change is corrected there alone. The `.claude/rules/` and `GEMINI.md` bullets and two
Consequences cite their sections the same way, and the Consequence on Antigravity's
duplicate no longer names its per-file limit. Options Considered and the notes above are
left as written: they record what was argued and corrected, and when.
