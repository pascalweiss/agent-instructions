---
title: "ADR-008: Onboarding an existing repository is an explicit init command, never automatic"
---

# ADR-008: Onboarding an existing repository is an explicit init command, never automatic

**Status:** Accepted

**Date:** 2026-09-01, rewritten in place 2026-10-15, amended 2026-10-17 (see "What changed
in the revision" at the end)

**Requirements:** FR-6, FR-9, FR-25, FR-28

---

## Context

FR-6 requires that onboarding a repository which already has hand-written instruction
files (the common starting case, an existing `CLAUDE.md`) never silently discards that
content. What was not yet decided: whether `compile` invents an authoring area on its own
the first time it runs, or refuses and leaves onboarding to something else.

A second, related gap found on review: a repository can also already have a
hand-written `AGENTS.md`, maintained separately from `CLAUDE.md` (Journey 01's own
motivating scenario for this tool). `init`'s migration must account for this too, not
only `CLAUDE.md`, or it would recreate exactly the class of silent data loss FR-6 exists
to prevent, since a subsequent `compile` always regenerates `AGENTS.md`'s full body from
fragments, overwriting whatever it did not capture.

## Options Considered

| Option | Risk of silent data loss | Predictability |
|---|---|---|
| `compile` auto-imports existing files into fragments the first time it finds none | Low for deletion, but auto-classifying content (which parts become `core: true`?) makes a judgment call on the user's behalf, unreviewed, before anything is shown | Low: the same command behaves completely differently depending on repository state |
| `compile` refuses if no authoring area exists; a separate `init` command performs the one-time migration explicitly | None: nothing is deleted or reclassified without the user seeing a diff first | High: `compile` always does the same thing, `init` is the one command that does something different |

### `compile` auto-imports

Gets a repository to a working baseline in one step, but makes at least one real
judgment call (how to classify existing content into fragments) inside a command whose
name suggests it only compiles, not that it might restructure the repository's
instruction files on first contact.

### Separate `init` command

`compile` against a repository with no `.agent-instructions/` (ADR-007) refuses with a
clear, actionable message, doing nothing else. A distinct `agent-instructions init`
command performs the one-time migration: creates `.agent-instructions/`, and for each
existing hand-authored file, creates one corresponding fragment. `CLAUDE.md`'s own
top-level content becomes one fragment with `core: true`, so it stays the entry file's
body. Each existing `.claude/rules/*.md` file becomes its own fragment with
`core: false` (the default), preserving its existing shape as a separate rules file.
`init` does not delete or modify any original file; running `compile` afterward is what
actually regenerates them from the new fragments, reviewed as an ordinary diff before
being committed, exactly like any other edit.

## Decision

**A separate, explicit `init` command handles first-time onboarding. `compile` never
creates an authoring area on its own**; against a repository with none, it refuses with a
message naming `init` as the next step.

`init`'s default classification, preserving existing placement rather than guessing at a
better one: `CLAUDE.md`'s own top-level content becomes one `core: true` fragment; each
existing `.claude/rules/*.md` file becomes its own `core: false` fragment. Moving a
specific fragment into the entry file later is a choice the person editing that fragment
makes deliberately, not something `init` decides for them.

**`init` writes `.agent-instructions/manifest.json`** as part of the migration, listing
every path it read a fragment out of: `CLAUDE.md` and each `.claude/rules/*.md`. Without
this the design above cannot run at all. `init` leaves those files in place by design, so
they are still on disk when the first `compile` starts, and that compile refuses any path
that exists without a manifest entry (ADR-007). Every file `init` just migrated would hit
that refusal, on every repository, so "run `compile` afterward and review the diff" could
never happen. Seeding the manifest states what the migration already means: from now on
these paths are this tool's output. The guard keeps protecting the case it was written
for, a file added by hand after onboarding, which is still unlisted and still refused.

**`init` writes one fragment of its own besides what it migrates: the default rule**,
`.agent-instructions/rules/agent-instructions.md`, `core: true`, telling every agent that
the instruction files are compiled and where to change them (ADR-012). It is the one
fragment no file was migrated into, and it is written for a repository only, since its
text describes one. It never displaces anything the repository already says: where a
`.claude/rules/` file yields a fragment of that name, compared without case for the same
reason as `core` below, that file is migrated as written and the default is left out.
So the first `compile` after `init` regenerates every migrated file as it was, and
`CLAUDE.md` with one paragraph added above its original content.

**If a hand-written `AGENTS.md` also already exists**, `init` does not guess whether its
content duplicates, extends, or has drifted from `CLAUDE.md`'s. It refuses, naming both
files, and asks the person running it to reconcile them into one source (typically:
decide what `AGENTS.md` says that `CLAUDE.md` does not, fold it into `CLAUDE.md` or a
`.claude/rules/` file by hand) before running `init` again. This is the same "refuse
rather than guess a classification" principle already applied to `compile` itself, now
also applied to the one input `init`'s original design overlooked.

### Amended 2026-09-06, during T5 (AINST-7): every entry file that is not the root `CLAUDE.md` is refused

The AINST-4 review left two inputs undecided, and building `init` forced the answer.
Both are files the original design ignored, and both would leave a repository feeding a
provider content this tool does not manage:

- **A hand-written `GEMINI.md`.** Antigravity auto-loads it alongside `AGENTS.md`
  (`docs/PROVIDERS.md`, "Antigravity: entry file"). The repository mapping never produces
  one, and the manifest never claims a path this tool does not own, so a stale one would
  keep reaching Antigravity forever, with no command ever mentioning it.
- **A hand-written `.claude/CLAUDE.md`.** It is Claude Code's other entry-file location
  (`docs/PROVIDERS.md`, "Claude Code: entry file"). `init` migrated only the root
  `CLAUDE.md`, so a repository using the nested one would keep its original file
  unmigrated and gain a generated root `CLAUDE.md` beside it: duplicated context rather
  than lost content, but still a first compile that surprises.

**Both are refused, on the same rule already applied to `AGENTS.md`: `init` refuses when
it finds any entry file other than the root `CLAUDE.md`, naming every one it found and
asking for manual reconciliation first.**

The damage differs across the three and the cause does not. `AGENTS.md` loses content,
because the first compile regenerates its whole body. The other two are never overwritten
and instead go on being loaded by a provider while nothing keeps them current. What all
three share is the question `init` cannot answer: whether the file duplicates, extends, or
has drifted from `CLAUDE.md`. Answering it is a classification, and refusing to classify
content on the user's behalf is this ADR's whole point, so one rule now covers all three
rather than three special cases covering one situation each.

Migrating `GEMINI.md` instead was considered and rejected. It would have to be claimed in
the manifest for the first compile to remove it, which means `init` causing the deletion
of a hand-written file, in the one command whose guarantee is that it deletes nothing.
Documenting either case and leaving the behaviour alone was rejected for the reason the
question was raised at all: it records the failure rather than preventing it.

The cost is more friction on exactly the repositories this tool is most useful to, which
is the same cost this ADR already accepted for `AGENTS.md`, for the same reason.

**A rules file scoped with `paths:` frontmatter is refused on the same rule.** Found
during the ticket's review, and decided the same way. Claude Code loads a
`.claude/rules/*.md` file carrying `paths:` frontmatter only for matching files
(`docs/PROVIDERS.md`, "Claude Code: rules directory"); the fragment format has no field
for that, and no other provider here has an equivalent mechanism. Migrating one verbatim
keeps Claude Code's behaviour exactly and, in the same step, inlines the rule
unconditionally into `AGENTS.md` for Codex, Antigravity and OpenCode, with the YAML block
itself arriving there as literal text. That is a change to what three providers are told,
made silently, by a command whose entire purpose is to change nothing without a person
seeing it. `init` therefore names the file and asks for the scoping to be removed, or the
file moved out of `.claude/rules/`, first.

**A `@path` import is migrated, and reported rather than refused.** The one case decided
the other way, and the difference is worth stating because it is what keeps the rule above
from becoming "refuse whatever is unfamiliar". Claude Code expands an `@path` line and
every other CLI reads it as literal text (`docs/PROVIDERS.md`, "Claude Code: entry file"),
so after the migration `AGENTS.md` carries a line pointing nowhere and the file behind it
reaches those three providers not at all. That is not a loss: without an `AGENTS.md` they
received nothing from this repository before onboarding either, the imported file is
untouched, and Claude Code goes on expanding the line exactly as it did. It differs from
`paths:` in kind, not only in degree: a rule that has lost its scope is applied where it
was never meant to be and can actively mislead an agent, while a dangling reference is
inert. Refusing would also block one of the two sharing shapes `docs/PROVIDERS.md` records
under "Claude Code: entry file", in the repositories this tool exists for. So `init`
migrates it and names every such line in its own report, which is the same treatment an
empty source gets: visible before the first compile rather than discovered in its output.

Four further refusals fall out of building the command, all the same principle applied
to inputs that cannot be migrated honestly rather than to ones that cannot be classified:

- **A symlinked source file, or a symlink anywhere on the way to a directory this tool
  writes.** A
  `CLAUDE.md` symlinked onto `AGENTS.md` is the shape ADR-001 retired and
  existing repositories may still carry. Reading through either would migrate the
  content of a file no message named, and for a directory it would additionally have the
  manifest claim paths resolving outside the repository, which a later prune would then
  delete there. Every segment is checked, not only the last one: a symlinked `.claude`
  does the same damage as a symlinked `.claude/rules`, and `lstat` reports the child of a
  linked directory as an ordinary one. Since AINST-12 the set of checked directories is
  every directory the target's mapping writes, the skill and subagent ones included, and
  the check itself lives in the Output Writer rather than here, because `compile` needs
  the identical refusal: `init` claims and reads, while a compile writes and deletes, and
  the guard that was only at onboarding time left the more destructive half uncovered.
- **A `.claude/rules/core.md`.** `CLAUDE.md`'s content becomes a fragment named `core`,
  and a rules file of that name would derive the same fragment name, which the loader
  refuses as a collision (ADR-007). `init` refuses first, so the refusal names the
  original file the person actually has to rename rather than two fragments they have
  never seen. The comparison ignores case, unlike the loader's: every fragment this run
  writes goes into one directory, and where that directory is case-insensitive `CORE.md`
  and `core.md` are one file, so the second write would replace the entry file's whole
  content with nothing reporting it. Refusing on both kinds of filesystem keeps the
  command from answering differently depending on where a repository is checked out.
- **A target that is not a directory.** Every check `init` makes reads "absent" for a
  target that is not there, and its own writes create their parents, so a mistyped path
  would otherwise be created rather than refused. `compile` already guards the same
  mistake the same way.
- **A source that is not valid UTF-8.** `readFileSync(path, "utf8")` does not fail on a
  byte it cannot decode, it substitutes U+FFFD and returns, so a `CLAUDE.md` written in
  Latin-1, which an older repository with accented text is exactly where to
  expect one, would be migrated with every accented character replaced, into a fragment
  documented as holding the original verbatim, and on into `AGENTS.md`. That is FR-6's
  own failure, "silently discards that content", reached by a decoder rather than by a
  delete. Guessing the real encoding is the kind of judgement this command hands back to
  a person everywhere else, so it refuses and names the file.

**One migrated file is removed by the first compile, and that is deliberate.** A source
file holding nothing produces no fragment, because the loader refuses a fragment with an
empty body, but it is claimed in the manifest all the same and the first `compile`
therefore prunes it. Leaving it unclaimed is not an option for `CLAUDE.md`, since compile
always produces that path and would refuse the entire first run over an empty one (that
entry file is instead regenerated empty, which `init` says in its own report), and
having the entry file and a rules file follow different rules here would be harder to
explain than the removal. This does not reopen the `GEMINI.md` reasoning above: what is
removed is an empty file, in a diff the person reviews before committing, and `init` names
each one in its own output rather than letting the deletion be discovered later.

### Amended 2026-09-21, during AINST-18: existing skills and subagents stay reported and untouched

Left open by AINST-12. Since then the tool writes five more kinds of location, for skills
and subagents, and `init` knows about none of them. AINST-12 closed the discoverability
half, so a target's existing capability directories are named in the report and the report
says the first compile will refuse rather than overwrite a colliding file
(`InitResult.unmigrated`). Whether onboarding should also migrate them the way it migrates
rules was left to this document.

**They stay reported and untouched: `init` reads none of them, migrates none of them into
a fragment, and claims none of them in the manifest.**

What decides it is what a real skill holds. Measured on the primary machine on 2026-09-21,
which is the target this tool exists for (FR-9) rather than a hypothetical one:
`~/.claude/skills/` holds 39 skills, every one of them carrying frontmatter, and
`~/.claude/agents/` does not exist, so the subagent half of the question is theoretical
today and the decision rests on the skills. Beyond `name` and `description`, those files
declare fields the fragment format does not model: `disable-model-invocation` in 14 of
them, `allowed-tools` in 7, and `metadata`, `user-invocable`, `argument-hint`, `when`,
`uses`, `agents` and `invocable` in a handful more.

A migration today drops every one of those fields, and the loader is not a place the loss
could surface: it refuses an unknown frontmatter key outright (`src/frontmatter.ts`), so
migrating a skill means either writing a fragment that will not load or writing one that
omits what the file said. `disable-model-invocation` is precisely what keeps a skill from
being invoked by relevance rather than by name, so 14 skills would change behavior with
nothing reporting it. That is FR-6's own failure, "silently discards that content", reached
by an omitted field rather than by a delete.

The difference between a rule and a skill that blocks migration is therefore not the
structural one. A rule is one file whose whole content becomes a fragment body, while a
skill is a directory whose frontmatter already carries a name and a description, and the
fragment format derives a name from the file instead (ADR-005). That difference is real,
and it is only a mapping somebody has to write. What actually blocks migration is that a
hand-written skill carries provider-specific fields this format has no place for.

**Migration is blocked, not refused for ever.** It waits on a prior decision: whether the
fragment format should carry provider-specific frontmatter at all. That cuts against this
tool's standing rule of emitting only fields a provider reads, so it is a decision of its
own rather than a detail of some later migration ticket. It is AINST-21, and it is
deliberately not answered here.

### Amended 2026-09-25, after AINST-21: the frontmatter blocker is resolved, two others remain

AINST-21 answered the question above: a skill, command or subagent fragment may carry one
block per provider whose lines pass through verbatim (ADR-009). Every field a hand-written
skill declares now has a place, so the reason recorded above no longer blocks migration.

**The outcome for existing skills is unchanged all the same: `init` still reports them
and leaves them untouched**, because measuring the same directory again on 2026-09-25
found two further obstacles that the frontmatter question had hidden, and either one alone
would make a migration lose content or fork it:

- **25 of the 40 skills carry files beside `SKILL.md`**: scripts, references, templates.
  A skill fragment compiles to `SKILL.md` and nothing else, so a migrated skill would lose
  everything its body refers to. This is a gap in the format, not in `init`: such a skill
  cannot be authored as a fragment either.
- **30 of the 40 are symlinks placed by `envi-agent-sync`.** Their source of truth is
  `~/.envi/agent-skills/`, another repository. Migrating one would fork it from the place
  it is maintained, and the symlink refusal above already declines to read through one.

Both are decisions rather than implementation details, and neither is taken here. They are
AINST-26, together with the one question the verification round raised for Commands:
Antigravity honours `disable-model-invocation` (`docs/PROVIDERS.md`, "Skills: frontmatter
beyond name and description"), which could give a command fragment an artifact of its own
there.

### Amended 2026-09-25, in AINST-26: `init` migrates skills, commands and subagents too

The two obstacles the previous amendment recorded are decided. A skill's supporting
files live in a resource directory beside its fragment (ADR-010), and Pascal settled
where a skill that `~/.claude/skills/` only links to belongs: with its source.
`envi-agent-sync` and the other install scripts that place those links keep them, and
extend them to every provider's skills directory (AINST-42), so the machine source never
forks a skill maintained elsewhere.

**`init` now migrates every hand-written skill, command and subagent of the target**,
because Pascal's standard for onboarding a project (AINST-29) is that it is complete
afterwards, not only its rules:

- `.claude/skills/<name>/SKILL.md` becomes `skills/<name>.md`, `.claude/commands/<name>.md`
  becomes `commands/<name>.md` and `.claude/agents/<name>.md` becomes
  `subagents/<name>.md`, with the matching `kind`. The machine target reads the same three
  directories in Claude Code's own directory (amended below, in AINST-57).
- `description` becomes the fragment's field. Every other frontmatter key goes verbatim
  into a `claude:` block (ADR-009), because it came from Claude Code's own directory and
  was written for Claude Code.
- A `name` that differs from the directory or file name is refused and named, since the
  fragment's name is its file's base name and a second one could only disagree (ADR-005).
- **A missing description is taken from the first paragraph of the text that is not a
  heading**, and every such case is listed in the report. That is the one place a
  migration supplies content, and it stays close to what Claude Code does for a skill or
  command that declares none, which is to show the first non-empty line of its body
  (`docs/PROVIDERS.md`, "Claude Code: skills"). For a body that opens with a one-line
  paragraph the two are the same, and the fragment states what Claude Code already showed.
  **They differ on purpose in two cases.** A body that opens with a heading gives Claude
  Code the heading and the migration the paragraph below it, because a title repeats the
  name rather than saying when to use the skill, and every provider but Claude Code
  chooses a skill by this text alone. A first paragraph spanning several lines gives Claude
  Code its first line and the migration the whole paragraph, which is what the sentence
  says rather than where the line happened to break. In both cases Claude Code too shows
  the migrated description once the first compile has written it, and the report has named
  each one for a person to read first. Found necessary by a dry run over the
  projects to be onboarded, where four skills and four commands carried no frontmatter at
  all.
- A skill's other files move into its resource directory (ADR-010).
- **A symlinked skill, command or agent is external**: reported, not migrated, not
  claimed. It stays where it is and is maintained at its source. This replaces, for these
  directories only, the refusal the 2026-09-06 amendment applies to a symlinked source
  file, because here a link is how a person deliberately installs someone else's skill,
  not a shape that hides which content is meant.
- Every migrated path is claimed in the manifest, so the first compile replaces the
  hand-written file with the compiled one instead of refusing it.

Implemented in AINST-41.

### Amended 2026-10-16, in AINST-57: the machine is onboarded into a source of its own

The machine-level source moved out of `~/.claude` into a repository of its own (ADR-003,
as rewritten in AINST-57), so `init --machine <root>` no longer reads the root it
onboards. **It reads Claude Code's directory**, wherever `AGENT_INSTRUCTIONS_CLAUDE_DIR`
or `CLAUDE_CONFIG_DIR` puts it: the entry file, `rules/`, `skills/`, `commands/` and
`agents/`, the same set and the same rules as a repository's `.claude/`. The fragments go
into the new root, and the manifest, which now lives per machine outside the source
(ADR-007, as amended in AINST-57), claims every file read, so the first compile replaces
each one in place instead of refusing it. The other providers' global files are claimed
while empty and refused while they hold content, as before.

Two refusals change with the manifest's place. A root whose authoring area exists is
onboarded already, and for a machine source that is usually a committed area cloned onto
this machine, so the repository's advice that an area without a manifest beside it is an
interrupted run, to be deleted, is not given there; the message says how to tell an
interrupted run apart instead. And a machine that already has a manifest is refused,
since seeding over it would forget every file it lists, and no later run could prune them.

A root that is a provider directory, `~/.claude` above all, is refused before `init` runs,
with a pointer to the new shape (ADR-003).

### Amended 2026-10-17, in AINST-59: a linked skill reaches every provider as a package

**What `init` does does not change.** A symlinked skill, command or agent is still
external: reported, not migrated, not claimed.

**What changes is how such a skill reaches the providers once it is left with its
source.** The AINST-26 amendment above had the script that placed the link extend it to
every provider's skills directory (AINST-42). AINST-59 decided to replace that path at the
machine level, and AINST-60 builds the replacement. The machine source declares the
directory of skills the link pointed into as a package, and `compile --machine` copies the
package's skills into every machine-level skill directory like a skill of its own
(ADR-013). The script that placed the links goes.

The skill still stays with its source, which is the half of the AINST-26 decision this
keeps. A link left in place by the old path is refused by the first compile that declares
its package, because it is a symlinked directory on the way to an output. It is never
written through.

## Consequences

- No command silently restructures a repository's instruction files as a side effect of
  what looks like a routine compile.
- The one thing onboarding adds rather than migrates is the default rule (ADR-012), and it
  arrives the same way as everything else: as a fragment, then as a paragraph at the top of
  `CLAUDE.md` and `AGENTS.md` in the first compile's diff, reviewed before it is committed.
- `init`'s output is fragments, not final generated files; the user still reviews a
  `compile` diff before anything is committed, so a bad classification is caught before
  it ships, not after.
- `compile`'s behavior is now uniform regardless of repository state: it either compiles
  from an existing authoring area, or refuses and says what to run instead. No hidden
  branch on "does an authoring area exist yet."
- A target's existing skills, commands and subagents stay a person's to manage. `init`
  reports them and stops there, and they gain nothing from this tool (no second provider's
  copy, no tracking) until they are migrated; since AINST-26 `init` migrates them, apart
  from symlinked ones, which stay with their source (see the amendment above). At the
  machine level they reach every provider as a declared package, as decided in AINST-59
  and built in AINST-60 (ADR-013).
- A pre-existing, hand-written `AGENTS.md` blocks `init` outright rather than being
  silently absorbed or silently overwritten by the first `compile` afterward. This is
  friction for the exact repository this tool is most valuable to (one with real,
  possibly-diverged `CLAUDE.md`/`AGENTS.md` content already), but the alternative is
  reintroducing FR-6's failure mode in the tool's own headline use case. Since the 2026-09-06
  amendment the same holds for `GEMINI.md` and `.claude/CLAUDE.md`, so a repository with
  more than one entry file is onboarded only after a person has decided what each of them
  says.

## What changed in the revision

**Extended 2026-09-13, in AINST-12.** The decision is unchanged; two things about what
`init` does are not what this document said.

The symlink refusal is no longer `init`'s alone. It moved into the Output Writer and
`compile` enforces it too, over every directory a target's mapping writes rather than
over `.claude/rules` only. That is recorded above rather than as a new decision, because
the principle it applies is the one this ADR already states: a path resolving outside the
target is one this tool must not claim.

`init` now also **reports the capability directories it leaves alone**. Since AINST-12 the
tool writes skills and subagents, and a target may already carry hand-written ones;
onboarding neither migrates nor claims them, exactly as before, so the first sign of that
used to be a compile refusing to overwrite one. It says so at onboarding time instead.
Whether it should migrate them the way it migrates rules was deliberately not decided
then, and was AINST-18. The amendment above settles it: they stay untouched, because a
hand-written skill declares fields the fragment format has no place for, and migration
waits on AINST-21 rather than being refused.

**Extended 2026-09-25, after AINST-21.** The outcome is unchanged; its reason moved. The
fields now have a place (ADR-009), and the amendment dated today records the two obstacles
that remain and where they are decided (AINST-26).

**Extended 2026-10-11, in AINST-48.** The migration is unchanged; `init` now writes one
fragment it did not migrate, the default rule ADR-012 decides, so "for each existing
hand-authored file, one corresponding fragment" is no longer the whole of its output. The
rule is core, so the first compile's diff, which this ADR describes as the original files
written back, now also carries one paragraph at the top of `CLAUDE.md`. `README.md`,
`docs/ARCHITECTURE.md` §3 and FR-25 in `docs/REQUIREMENTS.md` say the same.

**Rewritten in place 2026-10-15, in AINST-55.** The decision is unchanged; every premise it
takes from a provider now cites the `docs/PROVIDERS.md` section that holds it rather than
the document as a whole or a verification mark. Claude Code's showing the opening of the
text for a skill or command without a description, which this ADR, `README.md` and the
code stated with no source, is recorded there now as vendor documentation. Corrected on the
way: the reason a migrated key goes into a `claude:` block said it came from "a file only
Claude Code reads", which a `.claude/skills/` file is not, since OpenCode reads that
directory too; it came from Claude Code's own directory and was written for Claude Code.
The notes above are left as written.

**Corrected 2026-10-16, in AINST-57.** The AINST-26 amendment said that the migrated
description states what Claude Code already showed. That held only for a body opening with
a one-line paragraph: Claude Code shows the first non-empty line, a heading included, and
the migration takes the first paragraph that is not one. The behaviour is kept and the
bullet now says where the two differ and why. The same ticket added the amendment on
onboarding the machine into a source of its own. The notes above are left as written.

**Amended 2026-10-17, in AINST-59.** The AINST-26 amendment sent a skill linked from
another repository to every provider through the script that placed the link (AINST-42).
ADR-013 replaces that at the machine level with a package the machine source declares, and
the amendment before the Consequences says so. `init` is unchanged. The AINST-26 amendment
is left as written, as the record of what was decided then.
