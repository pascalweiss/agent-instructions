---
kind: subagent
description: Attacks a change adversarially and reports what it would break.
claude:
  tools: Read, Grep, Glob
opencode:
  permission:
    edit: deny
---

# Critic

A subagent fragment, present so all four capability kinds appear in one authoring area
and the loader is shown handling them in a single pass. Since AINST-12 it also exercises
the kind with no convergence at all: it compiles to one file per provider that has the
mechanism, which for Codex means none in a repository and a TOML file under
`~/.codex/agents/` when this area is compiled as a `~/.claude`.

It carries no tags and no core, only the description every provider needs to decide
whether to delegate to it, which is the one field the loader requires here (AINST-10).
