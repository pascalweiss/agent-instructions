---
title: "ADR-011: Rules reach Codex and Antigravity within their limits"
---

# ADR-011: Rules reach Codex and Antigravity within their limits

**Status:** Accepted

**Date:** 2026-09-26, revised 2026-10-12, rewritten in place 2026-10-15, revised 2026-12-24

**Requirements:** FR-3, FR-4, FR-23, FR-34 (FR-24 and FR-7 retired in the revision)

---

## Context

ADR-001 renders every rule into one `AGENTS.md` for the three providers it then took to
have no rules directory, on the finding that they load an entry file and nothing else.
Onboarding the first projects (AINST-29) produced files of 47 to 153 KB, and the sixth
verification round found that two of those providers do not read a file of that size:

- **Codex** stops reading project instructions at a size limit, silently. The limit is a
  setting on the reading side, lifted by the user configuration or an argument, never by
  a file inside the repository (`docs/PROVIDERS.md`, "Codex: limits").
- **Antigravity** caps every rule file and every always-on rule together, and what is
  over the budget becomes a file path the agent can open on demand; both apply to
  `AGENTS.md` as much as to any other rule file ("Antigravity: limits"). It also reads a
  rules directory of its own, `.agents/rules/*.md`, one file per rule, loaded at session
  start when the file declares `trigger: always_on`, and reads it together with
  `AGENTS.md` ("Antigravity: rules directory").
- **OpenCode** has no known limit ("OpenCode: limits").

The table under Options Considered keeps the figures the options were weighed with.

So the first premise of ADR-001 was incomplete: a provider without a rules directory does
exist (Codex, OpenCode), but Antigravity has one, and two providers cannot take the rules
as one file. Pascal's first priority for onboarding is that every provider sees what Claude
Code sees, redundantly if it has to be; his second is one approach for every project.

A second problem was raised beside it (AINST-43). Some repositories give an Agentflow pod
a subset of the rules through `agent_instructions.keep`, which prunes files not on the list
from a fixed candidate set (`AGENTS.md`, `GEMINI.md`, `.claude/rules/**` among them). That
works per file for a Claude pod and cannot work for a Codex pod, which has one
`AGENTS.md`: all rules or none. The answer this ADR first gave, and why it was withdrawn,
is the last of the options below.

## Options Considered

| Option | Codex sees every rule | Antigravity sees every rule |
|---|---|---|
| One `AGENTS.md`, as today | No, first 32 KiB | No, first 24 KB |
| `AGENTS.md` as an index, rules opened on demand | At start: no | At start: no |
| Raise Codex's limit by configuration; Antigravity rules one file each | Yes | Up to about 60 KB, the rest by pointer |

### One `AGENTS.md`, as today

Breaks the first priority silently for every repository but the smallest.

### `AGENTS.md` as an index

What OpenAI recommends for `AGENTS.md`, and what a provider does itself when it demotes
an over-budget rule to a pointer. As the design it gives up FR-4 for two providers by
choice rather than by their limit: a rule that has to be opened is not a rule in effect at
session start.

### Configuration, one file per rule

Each provider is served the way it can take the rules, which is what ADR-001 already did
for Claude Code. The Codex limit is a configuration value on the reading side, so it is
raised there. Antigravity's per-file limit and always-on budget are fixed, so the rules go
one per file, which is the shape that gets the most of them in, and beyond the budget
Antigravity's own pointers take over.

### A file holding a pod's selection (decided 2026-09-26, withdrawn 2026-10-12)

For the second problem the first version of this ADR decided a file of its own. A
repository whose `.agentflow.yaml` carried a `keep` list got `AGENTS.pod.md`: core and
exactly the rules the list retained, rendered like `AGENTS.md`, which the tool computed by
reading `agent_instructions.keep` and matching it against the Claude Code paths it wrote.
A pod's Codex was to read it through `project_doc_fallback_filenames=["AGENTS.pod.md"]`,
which Codex honours only while `AGENTS.md` is absent, so a pruned clone would read the pod
file and an interactive checkout ignores it. Antigravity pods were to follow once Agentflow
added `.agents/rules/**` to its candidate set, with a warning for a rule kept under one
directory and not the other. Two variants were tried and rejected on the way:
`AGENTS.override.md` replaces `AGENTS.md` for everybody and is never pruned, and an
Antigravity agent role naming the pod's rules (`--agent`) loads no workspace rule at all,
`AGENTS.md` included.

It was built in AINST-44 and withdrawn in AINST-51, for two reasons. AINST-46 decided on
2026-10-11 that this tool and Agentflow name each other nowhere in what they ship, and this
option made the tool read Agentflow's configuration and depend on two settings on
Agentflow's side. And nothing ever read the file: no Codex setup was ever
given the fallback setting. Which of a repository's files an
orchestrator hands its agents is decided in that orchestrator's own configuration; this
tool's job ends at every provider's files being present and correct.

### How a compile reports Codex's limit (decided 2026-12-24)

Until AINST-61 a compile warned about every `AGENTS.md` larger than Codex's default limit,
on machines that had raised it too. Agents took the line for a finding and asked whether to
shorten the rules. Three ways out were weighed:

- **Reword the line and read nothing.** Chosen. The output of a compile stays independent
  of the machine it runs on, and the line stays true wherever the file is read.
- **Let the integrator declare the limit Codex runs with**, as an option or a variable. The
  line would disappear, but the value would stand in two places, and when they drift apart
  the tool is silent about a file Codex cuts.
- **Read `project_doc_max_bytes` from Codex's configuration.** It gives up the decision
  below that the tool reads no other tool's configuration, and it answers only for the
  machine that compiles, while a repository's `AGENTS.md` is read on others.

### How a repository holds itself to Codex's default (decided 2026-12-24)

A note never fails anything, so a repository whose rules were cut down to fit Codex's
default can grow past it again without anybody noticing. Whether that matters is something
only its authors know: they may have readers whose Codex nobody configured, or none.

- **A setting in the authoring area, `settings.json`.** Chosen. It is versioned with the
  rules it is about, and every compile and every pipeline gets the same answer.
- **An option on the command line.** Each caller would have to pass it, and one that forgot
  would pass a file the others refuse.
- **A frontmatter field on a rule.** The limit is about all rules together, so no one
  fragment is the place for it.
- **Refusing the size for everybody.** It would fail every repository that is read only
  where the limit is raised, which is what this ADR recommends.

For what happens past the limit, writing the output and exiting non-zero was weighed
against refusing before the write. Refusing was chosen, as for every other problem a
compile finds in its input: the output the author has ruled out never reaches the working
tree.

## Decision

**Every rule fragment reaches Antigravity as its own file, `.agents/rules/<name>.md` with
`trigger: always_on`, in the authoring area's order. `AGENTS.md` stays as it is for Codex
and OpenCode.** Antigravity reads both, so it sees the part of `AGENTS.md` within its
per-file limit twice (`docs/PROVIDERS.md`, "Antigravity: rules directory", "Antigravity:
limits"); that is accepted until a way to keep Antigravity out of `AGENTS.md` is found,
and the implementation ticket checks for one.

**Codex's limit is raised where Codex is configured, not worked around in the output**
(`docs/PROVIDERS.md`, "Codex: limits"). Interactively that is `project_doc_max_bytes` in
`~/.codex/config.toml`, which the machine-level onboarding sets and `docs/GUIDE.md` states;
wherever Codex is started with arguments of its own, it is
`-c project_doc_max_bytes=262144`.

**A compile reports a size, not a truncation it cannot know about.** An `AGENTS.md` above
Codex's default and within the 262144 bytes recommended here is a `note:`: it names the
setting, says what happens without it, and says that the compiled output is correct. Above
262144 bytes the recommended setting does not cover the file either, so that is a
`warning:`. Neither changes the exit code.

**A repository may require Codex's default limit of itself.** With
`{"requireCodexDefaultLimit": true}` in `.agent-instructions/settings.json`, `compile` and
`compile --check` refuse an `AGENTS.md` larger than that default, naming its size and the
limit, and nothing is written (FR-34). It is meant for a repository that Codex has to read
completely where nobody raised the limit. Without the file, or with `false`, the paragraph
above holds. A settings file that is malformed or holds an unknown key is refused as well,
since a misspelt setting that was ignored would look like one that took effect.

**The tool reads no other tool's configuration and writes no file for one.** A
repository's output is the same whether or not something later hands an agent only part
of it (since the revision; the withdrawn option above says why).

**At machine level the same shapes apply.** The tool treats `~/.codex/AGENTS.md` as
subject to the same limit and the same configuration. Antigravity reads a global rules
directory, `~/.gemini/config/rules/`, the way it reads the workspace one
(`docs/PROVIDERS.md`, "Antigravity: machine-level paths"), so the machine mapping writes
every rule there as well, and keeps `~/.gemini/GEMINI.md`
beside it for the same reason `AGENTS.md` stays in a repository. The setting above works in
a machine source as it does in a repository.

## Consequences

- FR-4 holds for Codex and OpenCode, and for Antigravity up to its budget, which is
  Antigravity's ceiling rather than this tool's. The tool warns when a target's rules
  exceed 60 KB, its own estimate of that budget ("Antigravity: limits"), since the person
  editing them is the only one who can shorten them.
- ADR-001's premise is corrected rather than its decision: `AGENTS.md` is still the
  convergence file, it is no longer the whole of what a provider gets.
- The repository output gains one directory (`.agents/rules/`), ordinary output:
  recorded, pruned, checked.
- Codex's limit is a setting wherever Codex runs, not something a repository can carry.
  That is a step in the machine-level onboarding and in whatever else starts Codex, and
  nothing in a repository can check it. The note therefore also appears where the setting
  is in place, and there it asks for nothing. What a repository can check is that it does
  not depend on that step, which is what `requireCodexDefaultLimit` does.
- The requirement covers the `AGENTS.md` this tool writes. Codex counts every `AGENTS.md`
  from the root to the working directory together (`docs/PROVIDERS.md`, "Codex: limits"),
  so a hand-written one in a subdirectory still adds to it unseen.
- A version of the tool from before the setting ignores `settings.json` without a word, so
  the requirement holds in a pipeline only once its pinned version knows it.
- A repository compiled by an earlier version still lists `AGENTS.pod.md` in its manifest.
  Its next compile prunes the file like any other output the tool no longer produces, and
  `compile --check` passes after it; nothing has to be done by hand (covered in
  `src/cli.test.ts`).
- Implemented in AINST-44; the pod file withdrawn in AINST-51.

## What changed in the revision

**Revised 2026-10-12, in AINST-51.** The decision about a pod's selection,
`AGENTS.pod.md` computed from `.agentflow.yaml`, is withdrawn and kept above as a rejected
option, with the reason. FR-24 is Retired, and with it FR-7, which would have derived the
same configuration from fragment tags (UJ-04). The title lost its second half. Pulled
along in the same change: the `README.md` section on the pod file and the Codex setting's
wording, the warning about a rule kept for one pod's directory, the pod sentences in
`docs/ARCHITECTURE.md` (§1, §3 and §5) and `docs/REQUIREMENTS.md` (§2.2, the FR-24 and
FR-7 rows, §4.1 and the notes on FR-23, FR-24, FR-25 and FR-7), UJ-04's status, and the
epic entry for AINST-43.

**Rewritten in place 2026-10-15, in AINST-55.** The decision is unchanged. The Context
stated each provider's limit with its figure and setting name, and the Decision the
size of the part of `AGENTS.md` Antigravity reads twice; both now cite the
`docs/PROVIDERS.md` sections that hold the limits, so a CLI that changes a figure is
corrected there and here only if the decision moves. The figures the options were weighed
with stay in the Options Considered table, and the 60 KB threshold stays in the
Consequences, since it is this tool's own estimate. The machine-level paragraph now says
that the tool treats Codex's global file as subject to the same limit, which no round has
measured, rather than stating it as Codex's behaviour.

**Revised 2026-12-24, in AINST-61.** What a compile says about Codex's limit is now part of
the decision: a note up to the recommended setting, a warning only beyond it, with the two
rejected ways kept above. That the tool reads no other tool's configuration is unchanged,
and it is the reason for the choice. Pulled along: `docs/GUIDE.md` ("How much of the rules
each provider reads") and `docs/ARCHITECTURE.md`, which now names notes beside warnings.

**Revised 2026-12-24, in AINST-56.** A repository can now turn Codex's default limit into a
refusal, through `settings.json` in its authoring area; the rejected ways are kept above.
The default behaviour, and that the tool reads no other tool's configuration, are
unchanged. Pulled along: FR-34 and the note on it in `docs/REQUIREMENTS.md`,
`docs/ARCHITECTURE.md` (§3, the settings and the CLI entrypoint) and `docs/GUIDE.md` ("Make
Codex's default limit binding").
