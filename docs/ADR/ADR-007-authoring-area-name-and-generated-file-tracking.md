---
title: "ADR-007: Authoring area directory name and generated-file tracking via a manifest"
---

# ADR-007: Authoring area directory name and generated-file tracking via a manifest

**Status:** Accepted

**Date:** 2026-09-01

**Requirements:** FR-1, FR-5, FR-6

---

## Context

ADR-001 decided the authoring area lives "in a provider-neutral directory at the
repository root, not under `.claude/`," but never named it, which left T1 without a
concrete fixture path to test against. Separately, T3 (idempotent pruning) needs a way to
know which files in the target working tree this tool produced, so it can remove a stale
one (a fragment that was deleted) without ever touching a file it did not create itself.

## Options Considered

**Directory name:**

| Option | Risk |
|---|---|
| `agent-instructions/` | Same name as this tool's own repository; looks like a vendored copy of the tool's source, not a project's own content |
| `.instructions/` | Generic enough to collide with an unrelated existing convention elsewhere |
| `.agent-instructions/` | Matches the dot-prefixed convention `.claude/`, `.agents/`, `.opencode/` already use; unambiguous parentage |

**Generated-file tracking:**

| Option | Risk of leaking into model-visible content | Warns a human editing the file directly | Keeps a rules file identical to its fragment |
|---|---|---|---|
| Marker comment inside every generated file | Confirmed stripped from Claude Code's context, unconfirmed for the other three providers, so a marker could show up as literal clutter in what a model actually reads | Yes, visibly, before the edit happens | No: every generated file gains a line its fragment does not have |
| A manifest file listing every path last written | None: the manifest is not itself instruction content | No: nothing in the file itself signals it is generated | Yes |

### Marker comment

Would be self-describing (no separate state to keep in sync), and would also warn a
human opening the generated file directly not to hand-edit it, but risks becoming
literal, visible clutter for Codex, Antigravity, or OpenCode, since only Claude Code's
own documented behavior (HTML comments stripped before injection) was confirmed to hide
it, and `AGENTS.md` is exactly the file those three read. The human-warning benefit is
real but is picked up by `--check` instead (Consequences, below), a detective control
after the fact rather than a preventive one seen before the edit; that tradeoff is
accepted deliberately, not overlooked.

### Manifest file

A single JSON file listing the paths the last compile run produced. Diffing the new
output set against the manifest's previous set identifies exactly which files to remove.
Works uniformly for every output shape this tool produces and never touches what a model
actually reads.

## Decision

**The authoring area is `.agent-instructions/` at the repository root** (or at the root of
the machine source for the machine-level case, ADR-003), dot-prefixed to match the existing
sibling convention and to avoid any name collision with this tool's own repository.

**Generated-file tracking uses a manifest**, `.agent-instructions/manifest.json`, listing
every path this tool owns as of the last run. The machine level keeps its manifest per
machine and outside its source instead (amended below, in AINST-57). A path present in the previous manifest but
absent from the current compile's output is deleted; a path absent from the manifest is
never touched, regardless of what else lives alongside it.

"Owns" rather than "wrote" is deliberate, and the distinction only matters in one place:
`init` enters the paths it migrated from into the manifest without having written them
(amended below). Everywhere else the two readings coincide, since a path only enters the
manifest by being written.

### Amended 2026-09-02, during T1 (AINST-3): the area is a tree, not a flat directory

As originally written, this decision named the directory and said nothing about its
inside, which read as flat (`.agent-instructions/*.md`, in the Consequences below). T1
had to settle it to build the loader at all, and the flat reading was rejected:

**Fragments may live in subdirectories, and the loader walks the area recursively.** The
expected shape is one directory per capability kind (`rules/`, `skills/`, `commands/`,
`subagents/`), which is what makes an area readable once it holds all four (ADR-005) and
is also what allows a `kind: command` fragment and its corresponding `kind: skill`
fragment to sit side by side under the same name, which FR-11 and AINST-13 require.

Two limits keep that from turning the directory layout into a second, competing source
of truth:

- **A subdirectory is organization, never semantics.** `kind` comes from the frontmatter
  and from nowhere else, exactly as ADR-005 states. The loader does not infer a kind from
  a directory name and does not object to a `kind: skill` fragment sitting in `rules/`.
  The four directory names above are a convention for humans, not a rule the tool
  enforces.
- **A fragment's name is its file's base name**, so nesting does not reach the output
  path: `rules/git.md` and `git.md` both compile to `.claude/rules/git.md`. Two fragments
  of the same kind arriving at the same name is therefore possible across directories,
  and is refused at load time naming both, before anything is written. The rule is
  stated on kind and name, not on the output path, so it holds for two `core: true`
  fragments as well, even though neither of those produces a file of its own.

### Amended 2026-09-03, during T2 (AINST-4): `init` seeds the manifest

Found while reviewing this ADR against ADR-008, before either command was built. The two
decisions were mutually unsatisfiable as written, and neither document said so.

`init` migrates a repository's existing hand-written files into fragments and, per
ADR-008, deletes and modifies nothing, so `CLAUDE.md` and every `.claude/rules/*.md` are
still on disk when it finishes. No manifest exists yet, because no compile has ever run
there. The first `compile` then wants to write exactly those paths, finds them present
and unlisted, and refuses under the write-side guard above. The guard cannot tell a file
`init` just used as its source from one a person added months later; both are simply
"exists, not in the manifest".

**`init` therefore writes the manifest as part of the migration**, listing every path it
read a fragment out of. Those files become this tool's own output from that moment on,
which is what the migration means, and the first `compile` proceeds normally. The
alternatives were rejected: an override flag on `compile` would put the decision at the
wrong moment, long after the person could still tell which files were theirs, and having
`init` move the originals aside contradicts ADR-008's own guarantee that it never touches
them.

The guard itself is unchanged. A hand-authored file added *after* onboarding is still
absent from the manifest and is still refused, which is the case the guard exists for.

### Amended 2026-09-12, during T7 (AINST-9): entries, and which mapping wrote them

Two of the machine-level target's four destinations, `~/.config/opencode/AGENTS.md` and
`~/.gemini/GEMINI.md`, are outside `~/.claude` (ADR-003). They are recorded in the one
manifest at `~/.claude/.agent-instructions/manifest.json`, relative to it, with a leading
`..`, because a path this tool cannot record is a path it can never prune.

**A manifest entry is therefore no longer proof that a file is inside the target.** The
guard that made it so is not dropped: a target declares the closed list of paths it may
write outside its root, and an entry naming anything else is still refused as a corrupt
manifest. A repository target declares none, so nothing about it changes.

The entries stay relative on purpose. `~/.claude` is the working copy of the source,
cloned on machines whose `$HOME` differs, and an absolute entry committed on one of them
would be wrong on the others.

**The manifest therefore also records which mapping wrote it**, as a `scope` field beside
`version`. Without it the file is ambiguous in the direction that destroys work: every
entry a repository compile writes is target-relative, so a machine-level run pointed at a
repository reads them all as its own, prunes `AGENTS.md` and `.claude/rules/*.md` as
stale, and writes two files into the directory above. The field is written only for a
machine target, and an absent one reads as `repository`, which is what every manifest
written before this field existed meant; a repository's committed manifest is therefore
unchanged by this, and the version does not move.

### Amended 2026-09-21, during AINST-17: emptiness, not the manifest, gates directory removal

Raised by an adversarial review of AINST-12, against code already in place. `applyPlan`
removes a directory that a deletion emptied, walking up until something is left or until
it reaches a path the target does not own (`removeEmptyAncestors`,
`src/output-writer.ts`). It is the one destructive act in that component the manifest
does not gate, and the rule above reads as an absolute: a path on disk that this tool
does not list belongs to somebody else.

**Emptiness stays the gate, and directories are not recorded in the manifest.**

The absolute is an absolute about content. FR-6 is about never destroying content this
tool did not produce, and an empty directory holds no content. Git cannot represent one
either, so inside a repository the hazard is invisible to the very tool the output is
reviewed with.

The exposure is narrow besides. The walk only ever climbs the ancestors of a path this
tool itself produced and has just pruned, so a directory it can reach is one this tool
almost certainly created. That is a probability and not an invariant, which is why the
residue below is written down rather than argued away.

The alternative costs more than the hazard. Recording directories means a new manifest
schema, an answer to what happens when somebody puts a file into a listed directory, and
a version bump; and because the version check is strict equality in both directions, a
new build would refuse every manifest already committed to every onboarded repository,
none of whose contents changed at all.

The residue is accepted, not overlooked. A directory somebody created deliberately and
left empty, sitting in the ancestor chain of a pruned artifact, is removed. The run
reports only the file it pruned where it matters most, before anything happens:
`--check` cannot say which directory will end up empty, because that depends on the
state at the moment the last file goes, so the preview a person reads names the file
alone. A `compile` does name the directory, after the removal rather than before it.

### Amended 2026-09-25, after AINST-23 to AINST-25: more destinations, same rule

The machine-level counts in the 2026-09-12 amendment are that day's. The target now has
three rules files outside `~/.claude` (Codex's `~/.codex/AGENTS.md` joined the two named
there) and its skill, command and subagent directories outside it as well, Codex's and
OpenCode's included. Nothing about the manifest changed: every one of them is recorded
relative to the root with a leading `..`, and the `scope` field guards all of them the
same way.

### Amended 2026-10-16, in AINST-57: the machine manifest leaves the source

The machine source moved out of `~/.claude` into a repository of its own, and every
provider directory became an output (ADR-003, as rewritten in AINST-57). The manifest could
not move with the source, because the files it lists are per machine while the source is
shared by pulling it: a manifest committed with the source describes the output of
whichever machine compiled last, and on any other machine a skill removed upstream is
never pruned. Keeping it in `~/.claude` would have kept it in a directory that is now
output, and would have tied it to one provider.

**The machine manifest lives per machine, in the state directory,**
`~/.local/state/agent-instructions/machine-manifest.json`, which `AGENT_INSTRUCTIONS_STATE_DIR`
moves and `XDG_STATE_HOME` moves as well. A run aimed at a scratch home moves it with the
provider directories, so trying out a change never touches the machine's record of what it
owns, and a run that leaves it at its live place while the source is not the configured
main checkout is refused like one leaving a provider directory there (ADR-003, FR-27).
Considered and rejected: the Claude Code directory, which every run aimed elsewhere moves
anyway, but which is one provider's output among five.

**Each entry names its provider directory rather than where it is**, `.codex/AGENTS.md`
instead of `../.codex/AGENTS.md` or an absolute path, so that a variable can move a
directory without the manifest changing. That makes the old `..` entries and the reason
for them, a manifest cloned between machines, history. **The manifest also records where
each provider directory was** when it was written, under `directories`, and the next run
compares it with where the variables put the directory now. A difference refuses the run,
naming the directory, the variable and both places: the entries would otherwise resolve
into the new place, where a file of the same name is somebody else's and would be
overwritten as this tool's own or pruned as stale, while the files really written stayed
behind unmanaged. Set back, or with the files moved and the record changed, the run goes
ahead.

The rest is the 2026-09-12 amendment's: a machine target owns only the closed set it
declares, now Claude Code's files as well as the other providers', and `scope: "machine"`
is recorded. Nothing reads a manifest at the old place inside a source, so a machine
onboarded before this change is onboarded again; a repository compile that finds such a
manifest refuses on its scope, as before. The version stays 1, because no build of either
age reads the other's location, and a repository's manifest is unchanged.

## Consequences

- T1's fixture path is now concrete: `.agent-instructions/**/*.md` (fragments, at any
  depth) plus `.agent-instructions/manifest.json` (tracking), both produced/read by this
  tool alone. The manifest is skipped by name at the top level; everything that is not a
  `.md` file is skipped by extension.
- No instruction content anywhere carries a tool-specific marker; every provider's
  context stays exactly what the fragments actually say.
- The manifest can, in principle, drift from reality if someone hand-edits a generated
  file outside this tool. T6 (AINST-8)'s `--check` mode is the safety net for exactly this
  case, not a reason to add a second tracking mechanism here.
