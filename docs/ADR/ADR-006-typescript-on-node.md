---
title: "ADR-006: TypeScript on Node, distributed as a global npm package"
---

# ADR-006: TypeScript on Node, distributed as a global npm package

**Status:** Accepted

**Date:** 2026-09-01

**Requirements:** NFR-2, NFR-5, NFR-6

**Amended by:** ADR-014, which decides how the tool is distributed now that it is public. The
choice of TypeScript on Node stands.

---

## Context

No language or runtime had been chosen before this decision, which was already blocking
T1: parsing frontmatter, walking a directory, and generating output all need a concrete
implementation language before any ticket can start. Two requirements constrain the
choice directly: NFR-6 and NFR-2 (installed once per machine, no runtime dependency for a
repository that only reads the tool's output) and NFR-5 (fast enough to run interactively
right after an edit).

## Options Considered

| Option | Existing precedent in this ecosystem | Runtime dependency | Startup latency |
|---|---|---|---|
| TypeScript on Node | Yes: `agentflow` itself, the directly adjacent project | Node, already required for `agentflow` on every machine this runs on | Tens of milliseconds, not perceptible for this tool's workload |
| Go | None anywhere in this ecosystem | None: a static binary | Sub-millisecond, but not a difference this tool's workload can feel |

### TypeScript on Node

Reuses patterns, tooling, and test conventions already established by `agentflow`
(`__tests__/*.test.ts`-style layout, likely the same test runner), rather than
introducing a second language ecosystem for one small tool. Frontmatter and YAML parsing
(`gray-matter`, `js-yaml`), filesystem handling (`fs`), and CLI argument
parsing (`util.parseArgs`, built into Node since v18, no extra dependency for something
this small) are all mature and already familiar. Node is not a new dependency: every
machine this tool needs to run on already has it, because `agentflow` requires it.

### Go

Would give a genuinely dependency-free static binary and faster startup, the strongest
technical case for NFR-2 read in isolation. But nothing in this ecosystem uses Go today,
so choosing it means a second toolchain, a second set of conventions, and no shared
libraries or patterns to draw on, for a workload (parse some files, write some files)
where a compiled binary's speed advantage is not something this tool's own interactive
use (NFR-5) would ever make perceptible.

## Decision

**TypeScript on Node.** Distributed as a global npm package. For now, `npm link` from the
cloned repository is enough: this tool runs only on Pascal's own machines, so there is no
reason to publish to a registry (public npm or a private one) before there is a
second consumer.

## Consequences

- No new toolchain enters this ecosystem; whoever already works in `agentflow` can read
  and modify this tool's code without learning a second language's idioms.
- The tool's only runtime dependency (Node) is one every target machine already has for
  an unrelated, pre-existing reason, so NFR-2's "no extra tooling" guarantee holds for
  everything except the tool's own author-time invocation, which was never in scope
  (NFR-2 is about a repository *consuming* this tool's output, not about running the
  compiler itself).
- Revisit only if this tool ever needs to run somewhere Node genuinely cannot follow
  (unlikely, given `agentflow`'s own dependency on it), or if distribution needs to
  extend beyond Pascal's own machines. The second has happened: ADR-014 publishes the tool
  and distributes it as the package of a GitHub release.
