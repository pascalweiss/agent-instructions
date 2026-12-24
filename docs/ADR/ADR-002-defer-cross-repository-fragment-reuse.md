---
title: "ADR-002: Defer cross-repository fragment reuse"
---

# ADR-002: Defer cross-repository fragment reuse

**Status:** Accepted

**Date:** 2026-09-01, amended 2026-10-17

**Requirements:** FR-8, FR-32

---

## Context

FR-8 names cross-repository fragment reuse as a real want (Pascal's own example:
`.claude/rules/git-worktrees.md` exists independently, hand-diverged, in at least four
repositories) but explicitly not settled: if it happens at all, it must go through a
git-native mechanism, never through this tool synchronizing repositories on its own
(NFR-3). Pascal also stated directly that the compelling need driving this whole effort
is what happens inside a single repository, not cross-repository sharing.

## Options Considered

The real fork is binary, not a spectrum: build cross-repository sharing now, alongside
the authoring-area format itself, or cut it and let each repository own its complete
fragment set.

| Option | Solves the git-worktrees.md-style duplication now | Design risk |
|---|---|---|
| Build shared-fragments-as-submodule support in v1 | Yes | High: couples two undecided problems (compilation format, cross-repo distribution) before either is proven |
| Cut cross-repository reuse from v1 entirely | No, unchanged from today | Low |

### Build shared-fragments-as-submodule support in v1

Would directly fix the motivating example. But it means deciding the cross-repository
distribution architecture (submodule layout, path conventions, how a consuming
repository's manifest references an external fragment) at the same time as the
authoring-area format itself (ADR-001), which is not yet proven in real use anywhere.

### Cut cross-repository reuse from v1 entirely

Each repository authors and owns its complete fragment set. Shared conventions are still
copied and adapted by hand, exactly as today. The compiler itself gains real, immediate
value regardless (every repository correctly reaches all four providers, which no
repository does today), independent of whether cross-repository reuse ever gets built.

## Decision

**Cut cross-repository fragment reuse from v1 entirely.** The compiler operates on
exactly one repository's own authoring area. Nothing in ADR-001's fragment format assumes
or blocks a future submodule-based sharing mechanism (a fragment file is a fragment file
regardless of which git mechanism placed it in the authoring directory), but building
that mechanism now would mean solving it before the within-repo compiler has been used
anywhere for real.

Revisit once the compiler has seen real use and a genuine, repeated duplication pain
point resurfaces despite it, the same way `git-worktrees.md`'s drift motivated this
initiative in the first place.

## Amended 2026-10-17 (AINST-59): the decision is left for repositories

**This decision holds for repositories, unchanged.** AINST-59 decided that the machine
level reads other repositories' skills, which ADR-013 calls packages, and AINST-60 builds
it. The machine source declares them, and `compile --machine` copies them into every
machine-level skill directory.

That is not the reuse this ADR deferred, for two reasons:

- **A package is not a fragment.** It is a directory of finished skills in the format every
  provider reads, copied as it is, and never compiled.
- **The machine level is the one scope whose output nobody else has to reproduce.** A
  repository's output does have to be reproduced wherever the repository is compiled. That
  includes `compile --check` in its pipeline (NFR-7), where no home directory holds a
  package. It also includes any other workstation or worktree, where a package's checkout
  may be at another commit or missing.

So a repository still compiles exactly its own authoring area. A package declaration in a
repository is refused (ADR-013), and FR-8 stays deferred, still pending a git-native
mechanism if it is wanted at all.

## Consequences

- Shared conventions (for example `git-worktrees.md`'s content) are still hand-copied per
  repository for now, exactly as today, except each repository that adopts this tool now
  correctly compiles its own copy into all four provider formats, which no repository
  does today.
- No architecture decision here forecloses adding submodule-based sharing later: it would
  only add a new fragment *source* location for the authoring directory, not change the
  compilation model from ADR-001.
- v1's scope stays limited to one clearly bounded problem instead of two.
- As decided in AINST-59 and built in AINST-60, "exactly one repository's own authoring
  area" is the repository case only: the machine level also reads the packages its source
  declares (ADR-013, and the amendment above).
