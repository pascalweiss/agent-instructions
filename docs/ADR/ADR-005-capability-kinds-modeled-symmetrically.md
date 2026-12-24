---
title: "ADR-005: Capability kinds are modeled explicitly and symmetrically"
---

# ADR-005: Capability kinds are modeled explicitly and symmetrically

**Status:** Accepted

**Date:** 2026-09-01, rewritten in place 2026-10-15 (see "What changed in the revision" at
the end)

**Requirements:** FR-10, FR-11, FR-12

---

## Context

ADR-001 only modeled one capability kind: Rules. Pascal flagged this directly as an
asymmetry: Claude Code also has Skills, Commands and Subagents, each a genuinely
separate mechanism, and the tool's job is to treat all of these "capability kinds" (the
umbrella term introduced in `docs/REQUIREMENTS.md` §1.2) the same way across providers,
not just the one kind that happened to be designed first.

Research confirmed all four target providers have some form of all four kinds, but not
with matching granularity:

- Codex and Antigravity fuse Skills and Commands into one artifact: a skill file
  auto-converts into a slash command. Claude Code and OpenCode both keep them structurally
  separate mechanisms (`docs/PROVIDERS.md`, "Commands").
- Where a provider reads a skill or a subagent differs per kind: Skills converge on one
  directory for three providers, Subagents do not converge at all ("Skills: convergence",
  "Subagents: convergence"). What research had found when this decision was written,
  `.agents/` as one convergence point for both kinds among it, heads Options Considered
  below; the revision of 2026-09-13 records what the spike found instead.

## Options Considered

The options were argued with what research had found by 2026-09-01, kept here as it stood
then:

- Codex and Antigravity fused Skills and Commands into one artifact: a skill file
  auto-converted into a slash command. Claude Code and OpenCode both kept them
  structurally separate mechanisms.
- A `.agents/` directory convergence was found: Codex's shipped Skills system used
  `.agents/skills/` (repo) and `~/.agents/skills` (user); Antigravity's project-scoped
  skills and subagents used `.agents/skills/` and `.agents/agents/<name>/agent.md`;
  OpenCode already discovered `.agents/skills/` on its own. Codex's own documentation
  claimed a skill written this way "works in Codex, Claude Code, Gemini CLI, Cursor, and
  GitHub Copilot without modification," but this specific claim about Claude Code was not
  confirmed against Claude Code's own documentation, which names `.claude/skills/` as its
  convention instead. Treated as unverified (`docs/REQUIREMENTS.md` §6.5).

| Option | Matches every provider's actual shape | Avoids double-authoring for fused providers | Risk |
|---|---|---|---|
| Four independent, symmetric compilation paths (one per kind, always) | No: forces Commands as a fourth path even where it doesn't exist as one | No | Authors write two files for one native mechanism on Codex/Antigravity |
| Model by what a capability does, let the compiler decide artifact count per provider | Yes | Yes | More branching in the compiler than a fixed four-path model |
| Skip Skills/Commands/Subagents entirely, ship Rules only | N/A | N/A | Repeats the exact omission Pascal just flagged |

The three rows above are the options for one question, how many native artifacts a
capability becomes per provider, which is why they share those columns. The fourth
subsection below answers a different one that only came up once the format was being
implemented, and is kept here rather than in a separate ADR so the format's rejected shapes
stay in one place.

### Four independent, symmetric compilation paths

Simplest to describe, wrong to build: it would require authoring a separate "Command"
fragment for Codex and Antigravity even though their own native mechanism has no such
separate concept, one skill file already serves both purposes there.

### Model by what a capability does, decide artifact count per provider

A capability kind describes intent (passive context, invoked by relevance, invoked by
name, delegated persona), not a fixed one-to-one file mapping. The compiler decides, per
provider, whether that intent needs one native artifact or two.

### Skip Skills/Commands/Subagents entirely

Would repeat, at the requirements level, the exact gap Pascal identified: naming only
Rules and leaving the rest implicit. Rejected outright.

### A `name` frontmatter field for Skills and Subagents

Considered and rejected while implementing AINST-10, whose acceptance criterion asked for
a required `name` on a Subagent fragment alongside its `description`. Every target provider
does need a name for these artifacts, so the requirement behind the criterion is real; what
it does not need is a second place to author one. ADR-001 already derives a fragment's name
from its file base name, and the uniqueness check runs on that name together with the kind,
which is what lets a Skill and a Command share one (FR-11).

Adding the field would have created two sources for one value with no rule deciding which
wins when they disagree, and it would have been the only field in the format that duplicates
something the filesystem already states. The rejected shape is kept here because the
acceptance criterion still reads as though the field exists: it does not, and a name can
never be missing, since the loader already refuses the one file where there is nothing to
derive it from, a file called exactly `.md`.

## Decision

**Model capability kinds by intent, not by a fixed four-file mapping.** The fragment
format from ADR-001 gains a `kind:` field (default `rule`, values
`rule | skill | command | subagent`) alongside its existing `tags` and `core` fields. The compiler decides per provider, per kind, how many native artifacts a
fragment becomes:

- A `kind: rule` fragment compiles exactly as ADR-001 already describes.
- A `kind: skill` fragment compiles to the `.agents/skills/` convergence point for the
  three providers that read it (Codex, Antigravity, OpenCode), with a separate copy at
  `.claude/skills/` for Claude Code, which does not (`docs/PROVIDERS.md`, "Skills:
  convergence").
- A `kind: subagent` fragment compiles to one file per provider, because there is no
  convergence point for this kind. `.claude/agents/<name>.md`,
  `.agents/agents/<name>/agent.md` for Antigravity alone, `.opencode/agents/<name>.md`,
  and **no artifact at all for Codex**, which reads no subagent file inside a repository
  (`docs/PROVIDERS.md`, "Subagents: convergence"). This
  replaces the paired `.agents/skills/`/`.agents/agents/` shape the decision was first
  written with; see "What changed in the revision".
- A `kind: command` fragment compiles to `.claude/commands/` for Claude Code and
  `.opencode/commands/` for OpenCode, both genuinely separate mechanisms there, and is
  treated as the same artifact as its corresponding skill for Codex and Antigravity
  (FR-11): no separate file is authored twice for one native mechanism.

**Modeling kinds by intent also decides which frontmatter each one carries**, because a
field only means something where the provider mechanism behind that kind has somewhere to
put it. Two of ADR-001's fields are therefore conditional on `kind` rather than universal,
and the loader enforces both (AINST-10):

| Field | `rule` | `skill` | `command` | `subagent` |
|---|---|---|---|---|
| `core` | `true` or `false` | `core: true` refused | `core: true` refused | `core: true` refused |
| `description` | refused | required | optional | required |
| `tags` | optional | optional | optional | optional |
| a provider block (ADR-009) | refused | optional | optional, `claude:` and `opencode:` only | optional, `codex:` in TOML |

`description` is required for a Skill and a Subagent because it is the whole invocation
mechanism for both: every provider that has the mechanism at all shows a name and a
description at session start and loads the body only once one of them matches the task
(`docs/PROVIDERS.md`, "Skills: convergence", "Subagents: convergence"), so a Skill without
a description is authored content nothing can reach. (The qualifier was Codex's Subagents,
which no file defines inside a repository. At machine level they are a file since
AINST-23, and Codex requires the description there too, "Codex: machine-level paths".) It
is optional for a Command, which is invoked by name. It is refused for a Rule, the mirror
of the `core` rule above: a rule's body is concatenated into an entry file as prose and no
provider reads a description there, so the field would silently go nowhere.

**A description is one line.** `tags` has a block form because a list needs one; a
description does not, and YAML's `>` and `|` indicators are refused rather than read as a
description of `>`. Nothing is lost: the field holds one sentence or a few, and frontmatter
puts no limit on how long a single line may be. A multi-line form can be added later
without changing anything already authored, which is why it is not being designed now.

**A fragment's name is not a frontmatter field.** It comes from the file's base name, as
ADR-001 already decided, and that name is what the output path and the per-kind uniqueness
check are derived from. This holds for every kind including Subagents, and it matches every
provider rather than working against one: OpenCode takes a subagent's name from its
filename, Antigravity's path is `.agents/agents/<name>/agent.md`, and a Claude Code skill
is named by its directory (`docs/PROVIDERS.md`, "OpenCode: subagents", "Antigravity:
subagents", "Claude Code: skills").

Compilation for Skills, Commands and Subagents is sequenced **after** Rules, not because
these kinds matter less, but because Rules (ADR-001) was already fully designed and
proven at the time this decision was made. FR-10 makes their presence in the model
explicit specifically so none of them is ever silently dropped from scope by omission.

### Amended 2026-09-25, in AINST-23: a Subagent reaches Codex at machine level, as TOML

AINST-19 found that Codex reads a personal subagent definition at
`~/.codex/agents/<name>.toml` while still reading no project one (`docs/PROVIDERS.md`,
"Codex: machine-level paths"), and left the question
of writing it open, because the artifact is TOML where every rendering here was Markdown
with YAML frontmatter. Three questions followed, and one principle answers all of them.

**A fragment reaches every provider that has a verified file mechanism for its kind at
the scope being compiled, in whatever shape that mechanism takes.** That is what the
mappings already did, row by row; the Codex absence was the one place where the shape of
a file, rather than the absence of a mechanism, decided that a provider got nothing.

- **Yes, a `kind: subagent` fragment compiles to `~/.codex/agents/<name>.toml`**, with
  `name`, `description` and `developer_instructions` carrying the fragment's name,
  description and body, and nothing for Codex in a repository, which still reads no
  subagent file there. The fragment therefore reaches a different set of providers
  depending on the target. That is not new: Skills already reach Antigravity through a
  shared file in a repository and through a file of its own at machine level
  (`docs/PROVIDERS.md`, "Machine-level paths: convergence"), and in both cases the
  difference is the providers', which the mapping states rather than smooths over.
- **The rendering belongs in the Skill/Subagent/Command Compiler, as a third subagent
  shape.** It is a shape like the other two, and a separate module would split the one
  table the mappings now are (AINST-24). TOML is written by exactly one small function:
  `name` and `description` as basic strings, escaped, and the body as a multi-line literal
  string (`'''`), which needs no escaping at all, unless the body itself contains `'''` or
  a control character a literal string cannot hold, in which case it becomes an escaped
  multi-line basic string (`"""`). Codex accepts both forms without a warning
  (`docs/PROVIDERS.md`, "Codex: machine-level paths"), and it accepted the compiled file
  as well, run the same way before this was merged.
- **FR-12 changes**: a Subagent must produce nothing for Codex in a repository, and must
  produce `~/.codex/agents/<name>.toml` at machine level.

What it costs is stated rather than hidden. **A `codex:` provider block on a subagent is
TOML** (ADR-009: a block is written in the language of its file), and Codex refuses an
unknown key in this file by dropping the whole agent, where every skill reader tolerates
one (`docs/PROVIDERS.md`, "Codex: machine-level paths", "Skills: frontmatter beyond name
and description"). The tool cannot know Codex's vocabulary without modelling it, which
ADR-009 declined, so a misspelt key in that block surfaces as Codex's own warning at
start-up and nowhere earlier. A `codex:` block on a subagent compiled into a repository
reaches nothing and is reported as a warning.

### Amended 2026-09-25, in AINST-26: a command reaches Codex and Antigravity on its own

The Decision above has Codex and Antigravity reach a command only through a skill of the
same name, and AINST-13 made the missing skill a warning. Pascal's first priority for
onboarding every project (AINST-29) is that every provider sees exactly what Claude Code
sees, redundantly if it has to be, and a warning is a report of the gap, not a way to
close it.

**So a command fragment with no skill of its name now compiles, for those two providers,
to a skill file of its own**: `name`, the command's `description`,
`disable-model-invocation: true`, and the command's body, written where each of them
reads skills. `disable-model-invocation` is what keeps it a command: Antigravity honours
it and lists the skill only for invocation by name, exactly as Claude Code treats a
command (`docs/PROVIDERS.md`, "Skills: frontmatter beyond name and description"). Codex
does not honour it, so there the skill is
also offered by relevance; that is the closest its mechanism comes, and seeing the command
at all is what the priority asks for.

- **FR-11 still holds.** Nobody authors a second fragment: the skill is generated from
  the command. A command with a skill of its name produces nothing extra, and a body or
  description that differs from that skill's still warns, since those two providers then
  read the skill's wording.
- **Such a command must carry a description**, because every provider requires one of a
  skill ("Skills: frontmatter beyond name and description") and it is what each shows to
  decide whether the skill is the one wanted. The
  loader refuses a command that has no description and no skill of its name.
- **OpenCode sees such a command twice**, as its own command file and as a skill in
  `.agents/skills/`, which it also reads ("OpenCode: skills"). Accepted as the redundancy
  the priority allows.

Implemented in AINST-40.

## Consequences

- The fragment format gains one additive field (`kind:`); ADR-001's shape is extended,
  not redesigned.
- The compiler must know, per provider, whether a `skill`/`subagent` fragment needs one
  artifact or two, genuinely more branching than the Rules case, which is why it is
  sequenced second rather than built blind alongside Rules.
- The Claude-specific fallback (a separate `.claude/skills/` copy, and `.claude/agents/`
  as Claude Code's only subagent path) is confirmed required, not a hedge: Claude Code
  reads neither `.agents/` directory (`docs/PROVIDERS.md`, "Claude Code: skills", "Claude
  Code: subagents").
- **A Subagent costs one artifact per provider, a Skill two in total** (three at machine
  level, where Antigravity reads a directory of its own). That asymmetry was
  not anticipated when this ADR was written and is the single largest consequence of the
  decision as it now stands; the branching it predicted is real and lands entirely in the
  Subagent half.
- Commands are not a fully independent fourth compilation path; for Codex and Antigravity
  they ride along with Skills, reducing duplicated authoring rather than adding it.

- **Finding from empirical verification, not anticipated when this ADR was written**
  (`docs/PROVIDERS.md`, "Skills: convergence", "Subagents: convergence"): no provider
  tested auto-loads a Skill's or Subagent's full body at session start, only Rules-kind
  content does. A `kind: skill`/ `kind: subagent` fragment is therefore on demand
  everywhere, by each provider's own design (progressive disclosure), not by a limitation
  of this tool, and ADR-001's `core` flag has no meaning for it: there is no session-start
  entry file for such a fragment to be placed in, so `core: true` on one is refused at
  load time. Content that must reach a session regardless of whether a Skill/Subagent gets
  invoked belongs in a `kind: rule` fragment instead, never only in a Skill or Subagent.

## What changed in the revision

**Amended 2026-09-25, in AINST-23.** The Decision still says Codex gets no subagent
artifact, and that remains true of a repository. At machine level it now gets one, TOML
under `~/.codex/agents/`; the amendment above records why, and the per-kind table's
provider-block row now allows `codex:` on a subagent, since there is a file for it to
land in.

**Extended 2026-09-25, in AINST-21.** The per-kind table gained the provider blocks
ADR-009 adds. The command column allows only the two providers that receive a command
file, which is FR-11 again: Codex and Antigravity read the command as a skill, so a block
meant for them belongs on the skill of the same name. The decision itself is unchanged.

**Extended again 2026-09-13, after T9 (AINST-11), in AINST-12.** The decision is unchanged;
one of its premises was wrong. This ADR was written while `.agents/` looked like a single
convergence point serving Skills and Subagents alike, and its Context section still records
that as the research finding it was at the time. AINST-11 tested it, one isolated fixture
per candidate path against all four CLIs, and found the two kinds do not behave alike:
`.agents/skills/` is read by three providers, while `.agents/agents/` is read by
Antigravity and nobody else, OpenCode reads only `.opencode/agents/`, Claude Code only
`.claude/agents/`, and Codex reads no subagent file whatsoever. Its documented
`.codex/agents/` TOML definitions describe nothing present in `codex-cli 0.151.0`.

So the Decision's single skill/subagent bullet became two, and the Consequences gained the
asymmetry that follows: a Skill is two artifacts and a Subagent is one per provider. The
justification for a required `description` was narrowed in the same pass, since "every
provider tested" had quietly stopped being true of Codex Subagents. Recorded here rather
than as a superseding ADR, and the Context is deliberately left as written: it is the
record of what was believed when the decision was made, which is the thing an ADR exists
to keep.

Written 2026-09-01. **Extended 2026-09-12, after T8 (AINST-10), in AINST-16.** The decision
is unchanged. What was missing is that modeling kinds by intent decides their frontmatter as
well as their artifact count, which this ADR implied throughout and never stated: the
per-kind table, the `description` field AINST-10 added and the reason it is required for two
kinds, optional for one and refused for one, that a description is one line, and that a
fragment's name stays the file's base name rather than becoming a field. The `name` field
that AINST-10's acceptance criterion asked for is recorded in Options Considered with why it
was rejected, so the criterion and the code no longer read as a contradiction.

**Rewritten in place 2026-10-15, in AINST-55.** The decision is unchanged; the provider
behaviour it rests on is now cited from `docs/PROVIDERS.md` rather than restated, so a
change in a CLI is corrected there and here only if an outcome moves. The Context's
research findings of 2026-09-01, which the revision of 2026-09-13 left in place as the
record of what was believed, moved unchanged but for the past tense to the head of Options
Considered, which is the record of what the options were argued with; the Context now
cites the convergence sections instead. The Decision, both amendments and the Consequences
cite the section behind each premise instead of a CLI version, a verification round or
`docs/REQUIREMENTS.md` §3.1, and the reason a stand-in command needs a description no
longer rests on Codex alone, since every provider requires one of a skill. Options
Considered is left as written.
