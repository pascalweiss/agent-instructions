---
title: "ADR-004: Include a lightweight check mode in v1"
---

# ADR-004: Include a lightweight check mode in v1

**Status:** Accepted

**Date:** 2026-09-01

**Requirements:** FR-5, NFR-7

---

## Context

FR-5 already requires compilation to be idempotent: running the tool again against an
unchanged authoring area produces no diff. That already requires the compiler to be able
to answer, internally, "would this differ from what's currently committed."

Direct, first-hand evidence from earlier in this same effort that this class of check
catches real mistakes: in another project a link check was built after a directory
rename (`docs/adr/` to `docs/ADR/`) looked correct locally, on macOS's case-insensitive
filesystem, and was actually broken on Linux CI, sixty dead links, caught only because a
human happened to read the diff closely (AFLOW-473).

## Scope boundary

This is a small addition, not a genuine multi-way fork: FR-5 already requires the
compiler to know "would this differ from what's committed," so exposing that as a flag
costs almost nothing. The one boundary worth stating explicitly is what this tool does
*not* do: it does not generate or maintain a pipeline file (a GitLab pipeline, a GitHub
Actions workflow) in any consuming repository. Keeping such files in step across
repositories would be real, ongoing scope this tool has no reason to take on. What it
does is document one pipeline job for running the flag, which a repository copies into
its own pipeline and owns from then on, like any script its CI
happens to call. How that job obtains the tool, and that every
managed repository runs it, is ADR-012.

## Decision

**Include a lightweight `--check` flag in v1**: compile in memory, compare the result
against what is committed in the target, exit non-zero on any mismatch and print the
difference. Nothing is written, to the target or anywhere else.

## Options Considered

**Compile into a temporary directory, then diff that against the target.** The shape
this ADR originally decided on, and the obvious one before any of the compiler existed:
run the whole pipeline with the output path pointed somewhere disposable, then compare
two directories on disk.

Rejected while implementing the flag, because by then the pipeline had a better answer
already in it. Deciding what a compile would change is a step the write path has to take
anyway, and AINST-5 had made it a function of its own (`planOutput`) that only reads. A
temporary directory would mean materializing output nobody reads, comparing it against
the target a second way, and cleaning up afterwards, all to reach the conclusion the
write path reaches without any of it. It would also be weaker: a run that writes files
somewhere can be interrupted holding them, and a run that writes nothing cannot.

The mechanism was the only thing wrong with it. Everything the ADR decided about the
flag's existence, its scope, and its exit code was unaffected.

**Leave running the flag entirely to each repository.** The boundary this ADR originally
drew: the tool authors no CI configuration at all, and whether a repository calls the
flag from a pipeline, a hook, or not at all is its own choice. Narrowed in AINST-48,
because the choice was never made anywhere. No repository wired the flag in, while
ADR-007 relies on it as the only control against a generated file edited by hand, so the
safety net existed and caught nothing. Documenting one job does not cross the line this
option was protecting: the tool still writes no pipeline file and keeps none in step.

## Consequences

- A small, clearly-scoped flag ships in v1, built on logic FR-5 already requires, not a
  separate feature.
- The check cannot disagree with the compile it predicts, because the two run the same
  code and part only at the write. A second implementation of "what would change" is the
  thing most likely to drift from the first, and there is not one.
- `--check` is safe to point at a directory nobody wants touched, a read-only checkout or
  this repository's own committed test fixtures included, since it writes nothing at all.
- No pipeline file is generated or maintained by this tool; a repository copies the one
  job `docs/GUIDE.md` documents and owns it from then on (ADR-012), which keeps this tool's
  scope narrow.
- Gives Pascal a way to catch exactly the mistake class that already happened once in
  this effort (content changed without re-running the generator, or regenerated on the
  wrong side of a rebase) before it reaches a commit, not after.

---

**Corrected 2026-09-11, during T6 (AINST-8).** The decision is unchanged; the mechanism
it named was. "Compile into a temporary location" was written on 2026-09-01, before any
of the pipeline existed, and by the time the flag was built the Output Writer had been
splitting planning from applying for exactly this caller since AINST-5. The rejected
shape is kept in "Options Considered" above so the reasoning survives the rewrite.
`docs/ARCHITECTURE.md` §3 had already drawn the conclusion in passing, describing the
Rule Compiler's purity as what "lets the Check Engine diff it without touching the
target", while its own Check Engine paragraph beside it still said temporary directory.
Both now say the same thing.

**Revised 2026-10-11, in AINST-48.** The flag is unchanged; the scope boundary is
narrower. It said the tool authors no CI configuration and that running the flag anywhere
is each repository's choice. No repository chose to, so ADR-012 makes it a job every
managed repository runs, documented in `README.md`. The boundary now excludes what it was
there to exclude, a pipeline file the tool generates or keeps in step, and no longer
excludes documenting the job. The original wording is kept as a rejected option above.
The same sentence stood in `docs/REQUIREMENTS.md` §6, in the epic's T6 entry and in
`README.md`, and was corrected in all three.
