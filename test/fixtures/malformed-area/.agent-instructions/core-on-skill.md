---
kind: skill
core: true
description: Refused for its core, not for a missing description.
---

# Core on a skill

No provider loads a Skill's body at session start, only its name and description, so
there is no entry file for `core` to place this in (ADR-005). Accepting the field would
tell the author the body reaches every session when nothing reads it until the skill is
invoked.

It carries a description on purpose, so this file breaks exactly one rule, the way
every other fixture beside it does.
