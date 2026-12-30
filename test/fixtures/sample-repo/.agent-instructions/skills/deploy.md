---
kind: skill
description: Publishes a release, from the version bump to the deployment pins.
tags: [deployment]
claude:
  disable-model-invocation: true
  allowed-tools: Bash(git tag:*), Bash(git push:*)
opencode:
  metadata:
    owner: release
---

# Deploy

Publishes a release: bump the version, let the merge publish the artifacts, then move the
deployment pins.

The skill fragment and the command fragment of this name carry this body byte for byte,
which is the shape FR-11 asks for. Codex and Antigravity have no command mechanism of
their own, so they invoke the skill file as `/deploy` and never see a command file at all,
while Claude Code and OpenCode read the command file. Let the two drift apart and the
compiler warns, because the wording those first two providers get would then be the
skill's alone (AINST-13).

The two fragments' frontmatter differs, and that is not drift: a skill must carry a
description and a command need not (ADR-005). What the check compares is the body, and a
description only where the command authored one of its own.
