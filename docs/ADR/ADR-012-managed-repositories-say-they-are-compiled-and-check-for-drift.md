---
title: "ADR-012: A managed repository says its instructions are compiled, and checks for drift in its pipeline"
---

# ADR-012: A managed repository says its instructions are compiled, and checks for drift in its pipeline

**Status:** Accepted

**Date:** 2026-10-11, revised 2026-10-12, rewritten in place 2026-10-15

**Requirements:** FR-25, NFR-7, FR-4, FR-5

---

## Context

Every provider has to receive the same instructions (FR-3). A generated file edited by
hand breaks that twice: the provider reading that file now sees something the others do
not, and the next compile silently puts it back. Nothing in a managed repository stops
either. ADR-007 keeps markers out of generated files, because a marker could show up as
literal clutter in what a model reads, and names `compile --check` as the safety net
instead. ADR-004 shipped that flag and left wiring it anywhere to each repository, and no
repository did. So the only control was detective, and nothing ran it.

AINST-46 agreed four layers against the mistake, on 2026-10-11:

1. A principle for writing instructions, at machine level (CDEF-12).
2. A rule in every managed repository, telling every agent the files are compiled.
3. A hook that blocks an edit of a generated file in Claude Code (CDEF-15). It reaches
   only Claude Code sessions where it is installed, and not a write made through a shell.
4. `compile --check` in every managed repository's pipeline, which catches whatever got
   past the other three, from whichever agent or machine it came.

The second and the fourth belong to this tool. Both need a decision this repository had
not made: what `init` writes besides what it migrates (ADR-008), and how a pipeline obtains
a tool that has no registry publish (ADR-006) from a private repository.

## Options Considered

### Where the rule sits

| Option | Where Claude Code reads it | An agent given only some of the files | First compile after `init` |
|---|---|---|---|
| `core: true` | `CLAUDE.md`, ahead of everything else | gets it whenever it gets an entry file | adds one paragraph to `CLAUDE.md` |
| `core: false` | its own `.claude/rules/` file | gets it only when it gets that rule's files too | leaves `CLAUDE.md` byte for byte |
| A marker in every generated file | wherever the marker is | always | changes every file |

A fragment's name decides its place among the core fragments, and `agent-instructions`
sorts before `core`, so as a core rule it heads both entry files. That is where a person or
an agent about to edit one of them looks first, which is the point of the rule. Kept out of
core, it would miss an agent that is handed the entry files and not every rules file,
while it is the rule every agent needs. The marker stays rejected for ADR-007's reason.

### How a pipeline obtains the tool

| Option | Secret to manage | What runs is what the pin names |
|---|---|---|
| `git clone` at a pinned tag with the credentials the CI system gives every job, then `npm ci` | none | yes |
| `npm install -g git+https://...#<tag>` | none | npm packs and prepares it in between |
| A deploy token shared by the pipelines | a token to rotate | yes |
| Publish to a private npm registry | registry credentials | yes |

The clone is the README's own install, run in a container: no npm behaviour between the
tag and what runs, and no credential beyond the one every job already has. Installing from
a git URL authenticates the same way and adds npm's handling of git dependencies for
nothing. A deploy token is a secret somebody has to rotate. A registry publish is the step
ADR-006 put off until a second consumer exists; a pipeline is one, but a clone serves it
without a publish job, registry credentials, or a second distribution path beside
`npm link`.

### What the pin names

| Option | Readable | Needs a release step | When the tool's rendering changes |
|---|---|---|---|
| A tag `v<version>` | yes | yes | each repository moves when it recompiles |
| A commit SHA | no | no | the same |
| `main` | yes | no | every managed repository's pipeline fails at once |

A pin at `main` is no pin: a change to what a compile renders turns the pipeline red in
merge requests that have nothing to do with it. A tag and a SHA behave alike; the tag is
the one a person can read, and it gives `agent-instructions --version` a meaning to compare.

## Decision

**`init` writes a default rule into every repository it onboards:
`.agent-instructions/rules/agent-instructions.md`, `kind: rule`, `core: true`.** Its text,
held in `src/default-rule.ts`:

> The instructions for AI agents in this repository are written in `.agent-instructions/`
> and compiled by `agent-instructions` into the files each provider reads (`CLAUDE.md`,
> `AGENTS.md`, `.claude/`, `.agents/` and every other path listed in
> `.agent-instructions/manifest.json`). A generated file is never edited directly, because
> every provider must receive the same input: change the fragment and run
> `agent-instructions compile .`. The fragment and its output belong in the same commit,
> and `agent-instructions compile --check .` fails until they agree. An agent that cannot
> run `agent-instructions` does not change instructions at all, and says in its ticket or
> merge request that an instruction change is needed.

The rule names no environment an agent runs in. An agent that has the tool changes the
fragment and its output together; one that does not leaves instructions alone, so a merge
request never carries a fragment whose output is stale by design.

It is written after the migration and never over it. Where a rules file the repository
already had yields a fragment of that name, compared without case, that file is migrated as
written and the run says so. A machine target gets no default rule: the text names
`compile .`, tickets and merge requests, none of which describe the machine level. A repository
onboarded before this decision adds the same file by hand; `docs/GUIDE.md` quotes it, and a
test holds that quote to what `init` writes.

**A managed repository runs `compile --check` in its pipeline, with a documented job
to copy.** `docs/GUIDE.md` documents it for a repository anywhere, which downloads the
package of a GitHub release (ADR-014). The job decided here first clones this
repository at a pinned tag, runs `npm ci`, whose `prepare` script builds, and runs
`node dist/bin.js compile --check .` on the repository the pipeline runs for. It was tried
in a throwaway project before it was decided: it exited 0 on a compiled repository, and 1
with the diff once `CLAUDE.md` had been edited by hand.

**The pin is a tag named after `package.json`'s version, `v<version>`.** The first is
`v0.1.0`, on the merge commit of AINST-48. A change to what a compile renders raises the
version in its own merge request, and its merge commit is tagged, so that no build of
`main` renders differently from the version it reports. A repository moves its pin in the
same commit as the recompile that adopts the new rendering, since the committed output and
the tool that checks it agree only together.

**The tool still generates and maintains no pipeline file for any repository** (ADR-004,
as revised). It documents one job, and each repository copies it.

## Consequences

- An agent in a managed repository is told at session start, by every provider, that the
  files are compiled and where to change them, and so is an agent given only some of the
  files, as long as it gets `CLAUDE.md`, `AGENTS.md` or
  `.agents/rules/agent-instructions.md`. The rule is ordinary authored content: a
  repository may reword or delete it like any fragment, and `init` never touches it again.
- The first compile after `init` now adds a paragraph to `CLAUDE.md`, above the original
  content, where it used to write the original back unchanged. It is the one change that
  compile makes to `CLAUDE.md` (ADR-008, as revised).
- The pipeline is the control for every route the hook cannot see: a shell write, another
  provider, an agent on a machine without the hook. Since an agent without the tool changes
  no instructions, a red check is always a mistake to fix, never an expected state.
- A pipeline that clones the tool needs read access to the repository it clones. The job in
  `docs/GUIDE.md` downloads a public release and needs none.
- This tool now has releases. Each one is a version bump, a changelog heading and a tag
  (ADR-014), and a repository whose output was compiled by a newer local build than
  its pin fails its pipeline until both move.

## What changed in the revision

**Revised 2026-10-12, in AINST-51.** The rule as first worded told an agent without the
tool, named as "a pod agent", to change only the fragment and to say in its merge request
that a compile was needed. That named one orchestrator in a text the tool writes into
every repository, which contradicts the decision in AINST-46 that this tool and Agentflow
name each other nowhere in what they ship, and it made a merge request with stale output
an expected state, red in its pipeline by design. The rule now says that such an agent
does not change instructions at all and says so in its ticket or merge request. The
compiled files are committed, so an agent without the tool still reads them (NFR-2).

Pulled along in the same change: the option table's column about a pod's keep list became
one about an agent given only some of the files, the consequences no longer describe how
Agentflow prunes `.agents/rules/` (ADR-011, as revised, withdraws the pod file), and the
same wording was corrected in `README.md`, `docs/REQUIREMENTS.md` (the notes on FR-25)
and `docs/ARCHITECTURE.md` (§5).

**Rewritten in place 2026-10-15, in AINST-55.** The decision is unchanged. The Context said
ADR-007 keeps markers out because three of the four providers read them as literal text,
which ADR-007 never claimed: it found one provider confirmed to hide a marker and the
other three unconfirmed. The sentence now gives ADR-007's own reason and states nothing
about a provider.

**Revised 2026-12-24, in AINST-62.** The decision is unchanged. The tool is public now
(ADR-014), so `docs/GUIDE.md` documents a job that downloads a public release. "How a
pipeline obtains the tool" records the options as they stood in October, before a release
existed to download.
