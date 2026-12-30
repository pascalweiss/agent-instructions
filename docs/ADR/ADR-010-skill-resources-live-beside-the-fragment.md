---
title: "ADR-010: A skill's supporting files live in a directory beside its fragment"
---

# ADR-010: A skill's supporting files live in a directory beside its fragment

**Status:** Accepted

**Date:** 2026-09-25, rewritten in place 2026-10-15, amended 2026-10-16 (see "What changed
in the revision" at the end)

**Requirements:** FR-1, FR-3, FR-12, FR-20

---

## Context

Every provider reads a skill as a directory holding `SKILL.md` (`docs/PROVIDERS.md`,
"Skills"), and a skill keeps whatever else it refers to beside that file: scripts,
reference documents, templates. The fragment format compiles a skill to `SKILL.md` alone,
so a skill that needs one more file cannot be authored here at all, and a hand-written one
cannot be migrated without losing what its body points at. Of the skills
measured on 2026-09-25 that was 25 of 40.

Pascal set two priorities for the onboarding this unblocks (AINST-26, AINST-29): first,
everything works, every provider seeing exactly what Claude Code sees even where that takes
redundant copies; second, one approach in every project, never a variant per repository.

## Options Considered

| Option | Keeps one file per fragment | Loader knows the kind before it matters | Every provider gets the files |
|---|---|---|---|
| A directory fragment (`skills/deploy/SKILL.md`) | No | No: a directory is organisation today | Yes |
| A list of files in the frontmatter | Yes | Yes | Yes, but each file is named twice |
| A resource directory beside the fragment (`skills/deploy.md` plus `skills/deploy/`) | Yes | Yes, by name | Yes |

### A directory fragment

Mirrors the providers' own shape most closely. It breaks ADR-001 twice over: a
subdirectory of the authoring area is organisation and never reaches a name, and a
fragment's name is its file's base name, which would become `SKILL`. Every fragment would
need a second rule for where its name comes from.

### A list of files in the frontmatter

Explicit, and a second source for what the directory already states: a file added and
not listed is silently dropped, which is the failure this format refuses everywhere else.

### A resource directory beside the fragment

`skills/deploy.md` stays the fragment, named `deploy` as always, and `skills/deploy/` holds
whatever the skill needs beside `SKILL.md`. The pairing is by name, which the loader can
see without parsing anything.

## Decision

**A `kind: skill` fragment may have a resource directory: a directory beside it with the
same base name. Every file below it is copied, byte for byte, with its relative path and
its executable bit, into every copy of the skill for every provider, next to the
`SKILL.md` the compiler writes.** Redundant by design, which is the first priority: a
skill reaches Codex, Antigravity and OpenCode with exactly the files Claude Code gets.

- **A directory whose name equals a sibling fragment's base name is that fragment's
  resource directory**, never an organisation directory: no fragment is loaded from
  inside it. The pairing is a property of names, so it holds before any file is parsed.
- **Only a skill has one.** A resource directory beside a rule, command or subagent is a
  load problem, since none of those artifacts is a directory a provider would look into.
- **`SKILL.md` inside a resource directory is refused**, since the compiler writes that
  file from the fragment, and a second source for it could only disagree.
- **The mode travels with the bytes, as one bit.** A resource is often a script the
  skill's body runs by path, and a copy without the executable bit fails with "permission
  denied" while its content is perfect. The bit is the one git records, the owner's
  execute permission: an executable file is written as a checkout writes one (`0777` less
  the umask), any other as before. Nothing finer is kept, because the output is committed
  beside its source, and a distinction git does not record would be gone after the first
  clone and then reported as drift that no compile can remove. `init` keeps the bit too
  when it moves a skill's files into the resource directory.
- **The files are ordinary output.** Each is recorded in the manifest, pruned when it
  disappears, compared by `--check` (its executable bit included), and refused on a
  collision with a file the manifest does not list, exactly like `SKILL.md` (ADR-007).
  Nothing about a file's content is interpreted, so any file type works.
- A symlink inside a resource directory is refused, for the reason the Output Writer
  refuses one on the way to any output: what it points at is another tree.

## Consequences

- A real skill, supporting files included, can be authored and compiled for every
  provider, which removes the first of the two obstacles ADR-008 recorded for migrating
  hand-written skills. `init` can now move a skill's other files into its resource
  directory (ADR-008, as amended).
- The authoring area gains one naming rule: `name.md` and `name/` side by side mean a
  skill and its resources. A person who used such a pair for organisation before has to
  rename the directory, and is told so by the load problem.
- Output grows by one copy of every resource file per skill copy, two in a repository and
  three at machine level. Accepted: the files are small, generated, and the price of every
  provider seeing the same skill.
- Implemented in AINST-39; the executable bit in AINST-58.

## What changed in the revision

**Rewritten in place 2026-10-15, in AINST-55.** The decision is unchanged; the Context's
premise that every provider reads a skill as a directory holding `SKILL.md` now cites the
`docs/PROVIDERS.md` section that holds it.

**Amended 2026-10-16, in AINST-58.** The decision now names the executable bit. Until
then a copy was written with the default mode, so a script resource arrived in every
provider's copy as a plain file, and `--check` compared bytes only and reported nothing;
it was found while planning the machine-level onboarding, whose orchestrators call such
scripts by path. Keeping the whole permission mode, or the execute bits of owner, group
and others separately, was considered and rejected: git stores neither, so a checkout
would reset them and every clone would report drift.
