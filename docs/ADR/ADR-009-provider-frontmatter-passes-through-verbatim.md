---
title: "ADR-009: Provider-specific frontmatter passes through verbatim, one block per provider"
---

# ADR-009: Provider-specific frontmatter passes through verbatim, one block per provider

**Status:** Accepted

**Date:** 2026-09-25, rewritten in place 2026-10-15 (see "What changed in the revision" at
the end)

**Requirements:** FR-1, FR-3, FR-6, FR-9, FR-12, FR-13

---

## Context

The fragment format models `kind`, `core`, `description` and `tags` and nothing else
(ADR-001, ADR-005), and the loader refuses any other key. That was the right default
while the format had to prove itself, and it has one cost that AINST-18 measured rather
than assumed: of the 39 skills in `~/.claude/skills/` on the primary machine, 14 declare
`disable-model-invocation`, 7 declare `allowed-tools`, and a handful declare `metadata`,
`user-invocable` or `argument-hint`. None of those can be expressed as a fragment. A skill
that must only ever be invoked by name cannot be authored here at all, and a hand-written
one cannot be migrated without silently changing how it is invoked (ADR-008, as amended).
FR-9 promises that the machine's own instructions compile through this tool; without
those fields that promise covers the rules and stops short of the skills.

The tool's standing position is that it emits only fields a provider reads. It refuses
`core: true` on an invoked kind and drops `tags` from every artifact for that reason
(ADR-005). Carrying `allowed-tools` into `.claude/skills/` would be the first field it
writes for one provider and not the others, so the shape of that exception is the
decision.

Four findings of the fifth verification round constrain it, each established by running
the CLIs rather than by reading about them. They are recorded at the head of the options
below, as what the options were argued with; how the CLIs behave now is in
`docs/PROVIDERS.md`, "Skills: frontmatter beyond name and description", "OpenCode: skills"
and "Codex: machine-level paths".

## Options Considered

The options were argued with what the fifth verification round found, as it stood on
2026-09-25:

- **Every skill reader tolerated frontmatter it did not define.** Claude Code, Codex,
  Antigravity and OpenCode all listed a skill that carried a key none of them define, a
  nested map, or another vendor's fields.
- **Tolerating was not ignoring.** Antigravity honoured `disable-model-invocation: true`
  and hid the skill from its model exactly as Claude Code does, although its documentation
  never mentions the field. A field one provider defines can change another's behaviour
  when both read one file.
- **OpenCode read either skill copy.** It deduplicated `.claude/skills/` against
  `.agents/skills/` by name, and which copy it kept varied from run to run, at project and
  at machine level alike.
- **Codex's subagent file was the opposite of lenient.** `~/.codex/agents/<name>.toml`
  refused an unknown key by dropping the whole agent with a warning. It is also TOML, where
  every other artifact here is Markdown with YAML frontmatter.

| Option | Can express a real skill | Tool tracks vendor vocabularies | Format stays validatable |
|---|---|---|---|
| Refuse provider-specific fields | No | No | Yes, fully |
| Model each field as a fragment key | Only the fields modelled so far | Yes, all four, indefinitely | Yes, fully |
| Pass through one block per provider, verbatim | Yes | No | Structure yes, values no |

### Refuse provider-specific fields

Keeps the format exactly as clean as it is and rules out, permanently, every skill that
needs one of these fields, which on this machine was 25 of 40 on the day this was
written. FR-9 would then mean that rules are
compiled and skills are maintained by hand beside them.

### Model each field as a fragment key

`disable-model-invocation: true` as a first-class key, rendered into every provider that
defines it. Validatable, and it looks tidy until the maintenance is counted: this
repository would own a table of every provider's frontmatter vocabulary, per kind, and
`docs/PROVIDERS.md` already shows those vocabularies moving under it between minor
versions. The fifth round adds a sharper objection. Which providers "define" a field is
itself an empirical question with surprising answers (Antigravity and
`disable-model-invocation`), so a modelled key would need a verification round for every
provider it claims to reach, and a new one each time a CLI ships.

### Pass through one block per provider, verbatim

A block per provider, holding lines the tool copies into that provider's artifacts
without interpreting them. The author says what a provider should read, in that
provider's own terms; the tool decides only where it lands. The format becomes open inside
the blocks by construction, and the tool gives up validating what a block says. It keeps
validating everything about where a block may appear and what it may not override.

Three variants of this were considered and rejected:

- **One undifferentiated `extra:` block written into every artifact.** Simpler, and wrong
  for every case that motivated the decision: `allowed-tools` would reach Codex and
  OpenCode as well, and a `disable-model-invocation` meant for Claude Code would hide the
  skill from Antigravity through the shared `.agents/skills/` file. The author could not
  say which provider a field is for.
- **Blocks keyed by artifact rather than by provider** (`agents-skills:`,
  `claude-skills:`). Precise about files, and it makes the author learn this tool's output
  mapping, which ADR-005 exists to hide. It also cannot follow OpenCode, which reads
  whichever copy its scan ends on.
- **Parsing the block as YAML and re-rendering it.** Values could be normalised and
  merged structurally, at the price of the general YAML parser this package deliberately
  does not have (no runtime dependencies), and re-rendering would still need a TOML writer
  for Codex. Copying lines verbatim needs neither.

## Decision

**A `kind: skill`, `kind: command` or `kind: subagent` fragment may carry one block per
provider, named `claude:`, `codex:`, `antigravity:` and `opencode:`. A block's lines are
written verbatim into every artifact that provider reads for that fragment.**

```markdown
---
kind: skill
description: Opens a worktree and a tmux session for a ticket
claude:
  disable-model-invocation: true
  allowed-tools: Bash(git worktree:*), Bash(tmux:*)
opencode:
  metadata:
    owner: pascal
---
Body, identical for every provider.
```

### What a block is

- The provider key carries no value on its own line (`claude:`), and the block is every
  following line that is indented or blank, up to the first line that is neither. An
  empty block is refused, since it passes nothing through.
- The indentation of the block's first line is its base, every line of the block is
  indented at least that far, and the base is removed when the lines are written. Tabs are
  refused as indentation, which YAML forbids anyway. Nothing else about a line is
  changed: not quoting, not spacing, not comments.
- **A block is written in the language of the file it lands in.** That is YAML
  frontmatter for every artifact except Codex's subagent file, where it is TOML
  (`model_reasoning_effort = "high"`). The rule is the file's rather than the block's
  because the tool never translates a block, which is what lets it carry anything the
  provider accepts, tables and nested maps included.
- **The tool reads a block's top-level keys and nothing more.** In YAML a top-level entry
  is a `key:` line at the base indentation; the lines after it that are indented further,
  or that are `- ` items at the base indentation, belong to it. In TOML a top-level key is
  a `key =` line at the base indentation before the first table header; everything from a
  header on belongs to that table. Keys must be written plain, since a quoted or flow key
  is where these two small grammars would otherwise have to grow. A key appearing twice in
  one block is refused.

### Where a block is refused

- **On a `kind: rule` fragment.** A rule's body is prose loaded at session start by every
  provider, and FR-3 and FR-4 require it to reach every provider the same way. A block
  there would either go nowhere, since `AGENTS.md` has no frontmatter, or make one
  provider's rules differ from the others', which is exactly what those requirements
  forbid. The obvious candidate, Claude Code's `paths:`, is the case ADR-008 already
  refuses at onboarding for the same reason: a rule that loses its scope for three
  providers is applied where it was never meant to be.
- **For a provider that has no artifact of that kind in either mapping.** Codex and
  Antigravity receive no command file, because a skill file is their command (FR-11), so
  `codex:` and `antigravity:` on a command are refused, and the message says to put them on
  the skill of the same name. Refusing at load time is right because the answer does not
  depend on the target.
- **For a key the tool writes itself.** `name` and `description` everywhere, `mode` in
  OpenCode's subagent file, and `developer_instructions` in Codex's. A block cannot
  override what the fragment already states, so a fragment's name stays its file's base
  name (ADR-005) with no second source that could disagree with it, and a description
  stays one line in one place.

### Where a block goes

- **A provider's block reaches every file that provider reads for the fragment**, and a
  file several providers read carries the blocks of all of them. For a skill that means:
  `.agents/skills/` carries Codex's, Antigravity's and OpenCode's blocks, and
  `.claude/skills/` carries Claude Code's and OpenCode's, because OpenCode reads both and
  lists only one of the two copies (`docs/PROVIDERS.md`, "OpenCode: skills"). At machine
  level `~/.claude/skills/` carries Claude Code's and
  OpenCode's, `~/.agents/skills/` Codex's and OpenCode's, and Antigravity's own global
  directory Antigravity's alone. Commands and subagents are one file per provider, so each
  file carries exactly one block.
- **Where two blocks meet in one skill file, a key written in both must be written
  identically**, and it is written once. Written differently, the file cannot honour both,
  so the pair is refused at load time. Which pairs can meet is a property of the mappings,
  not of the target: Claude Code's block meets OpenCode's, and Codex's, Antigravity's and
  OpenCode's meet each other; Claude Code's never meets Codex's or Antigravity's, so those
  may disagree freely.
- **The file is written in a fixed order**: the fields the tool renders first, then each
  block's entries in the provider order `claude`, `codex`, `antigravity`, `opencode`,
  skipping an entry already written.
- **A block whose provider receives nothing from this fragment under the current target
  is reported as a warning.** A `codex:` block on a subagent compiled into a repository is
  the case: Codex reads no subagent file there (`docs/PROVIDERS.md`, "Codex: subagents").
  The block is authored content that reaches nothing, which is precisely what a compile
  warning already means (`commandFusionWarnings`), and it cannot be a load-time refusal
  because the same fragment reaches Codex under the other mapping.

## Consequences

- A real skill can be authored, and a hand-written one can be expressed as a fragment
  without losing a field. That removes the frontmatter half of what blocked migration in
  ADR-008. It does not remove the rest: most skills on this machine also carry files beside
  `SKILL.md`, and most are symlinks into another repository. Both are AINST-26.
- The format is open inside a block, deliberately. The loader still refuses an unknown
  top-level key, and says that provider-specific fields go into a provider's block, so a
  typo outside a block stays an error.
- **The tool no longer vouches for everything it writes.** A misspelt field in a block
  reaches the provider as written. For most artifacts that is inert, since every skill
  reader tolerates unknown fields, but Codex drops a subagent whose TOML carries a key it
  does not define and says so only in a warning at its own start-up (`docs/PROVIDERS.md`,
  "Skills: frontmatter beyond name and description", "Codex: machine-level paths"). The
  documentation says so, because the tool cannot.
- **A block on a shared skill file is read by every provider of that file.** An author
  writing `disable-model-invocation: true` into `codex:` also hides the skill from
  Antigravity in a repository, where both read `.agents/skills/` (at machine level
  Antigravity reads a directory of its own). The tool cannot scope below a file, and
  `docs/PROVIDERS.md` records which readers interpret which fields ("Skills: frontmatter
  beyond name and description"); that table, not this tool, is where such an interaction
  is found.
- FR-3 is not weakened. A block configures how a provider invokes a fragment, never what
  the fragment says: the body stays byte-identical across providers, and rules, whose
  body is all there is, accept no blocks at all.
- A fifth provider (NFR-4) adds one block name and one reader entry per artifact it reads.
- Nothing about the secrets stance changes. Everything this tool writes is committed, and a
  block is written like the rest, so a block must not carry a credential. That is also why
  MCP configuration stays out of scope (`docs/PROVIDERS.md`, "Other mechanisms") even
  though a Codex subagent block could technically hold an `[mcp_servers]` table.
- The decision is implemented in AINST-24; Codex's subagent file, the one TOML artifact,
  came with AINST-23.

## What changed in the revision

**Rewritten in place 2026-10-15, in AINST-55.** The decision is unchanged. The four
findings of the fifth verification round that the Context stated in the present tense
moved, dated and in the past tense, to the head of Options Considered, which is the record
of what the options were argued with; one of them, that OpenCode keeps either skill copy
at random, has stopped holding, and stating it as current was the kind of copy that goes
stale. The Context and the Decision now cite the `docs/PROVIDERS.md`
sections instead, and the Decision's reason for writing OpenCode's block into both skill
copies rests on OpenCode reading both and listing one, which holds whichever copy it keeps.
Options Considered is otherwise left as written.
