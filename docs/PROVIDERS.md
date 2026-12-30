# Provider Reference: Claude Code, Codex, Antigravity, OpenCode

Everything known about how each AI coding CLI discovers and loads instruction content,
organized by aspect first and by tool within it, so the four tools can be compared at each
point rather than read as four separate stories. This document is deliberately independent
of the `agent-instructions` tool's own design: it describes the four CLIs as they are, and
would be just as true if this tool did not exist. `docs/REQUIREMENTS.md` and the ADRs cite
this document instead of restating its content.

Sources are marked per claim: **vendor docs** (as published, 2026-09-01), or **verified**
(confirmed by directly running the CLI against a controlled probe repository, or against a
scratch home for the paths that live outside any repository, see "Empirical verification"
at the end). Vendor documentation turned out wrong or incomplete more than once here, so
the distinction matters. A dated **Verified (yyyy-mm-dd)** mark names the round it comes
from and, with it, the CLI versions listed there, because a path can stop or start being
read between versions and one of them did. The eighth round re-ran the paths named here
against the versions it lists, all but the few it names as not re-run; a claim it
confirmed carries its date, and a claim it changed says what changed.

**Citing this document.** Every aspect has one section per CLI, headed `<CLI>: <aspect>`,
and one comparing all four, headed `<Aspect>: convergence`. Another document, or a comment
in `src/`, that rests on a provider's behaviour cites the section holding it by its
heading, as in (`docs/PROVIDERS.md`, "Codex: limits"), and does not restate what the CLI
reads, where, or since which version; a change in a CLI is then corrected here, and
elsewhere only where a decision's outcome changes. The headings are therefore stable: one
is renamed only together with every citation of it, found by searching for the heading's
text. The aspects from "Entry files" to "Subagents" describe a repository; everything a
CLI reads outside one is under "Machine-level paths", except a finding one fixture
established at both levels, which stays in the aspect's section and is pointed to from
there. Dated records elsewhere (an ADR's Options Considered and its revision notes, an
epic's ticket text, `changelog.md`) keep what they recorded, and the tool's own thresholds
and recommended settings are its decisions rather than restatements of this document.

## Entry files

Rules are the one capability kind every provider has some form of: content injected into
every session automatically, no invocation needed. This aspect and the next two cover them:
the entry file every provider reads at the root of a repository, the rules directory some
of them read beside it, and how much of either they take.

### Claude Code: entry file

`CLAUDE.md` at the repository root (or `.claude/CLAUDE.md`), loaded in full (vendor docs,
**verified**). Reads `AGENTS.md` only as a fallback for a missing `CLAUDE.md`, since
`claude 2.1.277`; see the paragraph after this one. Two ways to share content with
`AGENTS.md` regardless of that fallback: a plain symlink (`ln -s AGENTS.md CLAUDE.md`) or
a `CLAUDE.md` that starts with `@AGENTS.md` and appends Claude-specific content below it.
Supports `@path` imports (expanded only inside Claude Code; a plain-text reader, including
every other CLI, sees the literal string). **Re-verified (2026-10-12)**, eighth round,
`claude 2.1.284`, without a self-report and without credentials: an `InstructionsLoaded`
hook passed with `--settings` receives the absolute path of every instruction file loaded
at session start, and it named `CLAUDE.md` and `.claude/CLAUDE.md` in a repository, each
from its own fixture, and nothing from `GEMINI.md`, `.agents/rules/` or `.codex/`. The
same hook covers the rules directory and the machine-level files ("Claude Code: rules
directory", "Claude Code: machine-level paths").

**It loads no instruction file from a session's scratchpad** (**Verified (2026-12-24)**,
tenth round, `claude 2.1.357`): in a repository under a directory laid out as
`claude/s/<12 digits>/scratchpad`, `CLAUDE.md` was not loaded, no `InstructionsLoaded` hook
fired, and the debug log said `not loading <path>` with that reason for each file, while
the skills, commands and subagents beside it were listed as usual. The same repository in
another temporary directory was loaded in full. The log names two more such places, a
`claude/<project>/<session id>/scratchpad` and any folder named `.artifact-work`, neither
of which was tried. When this began was not established.

**`AGENTS.md` is a fallback, not a second entry file** (**Verified (2026-10-03)**, seventh
round, `claude 2.1.283`; vendor docs say since `2.1.277`). Under the default setting
Claude Code reads `AGENTS.md` and `.claude/AGENTS.md` only when no `CLAUDE.md`,
`.claude/CLAUDE.md` or `CLAUDE.local.md` exists in the working directory or above it.
`~/.claude/CLAUDE.md` and `.claude/rules/` do not count for that check and keep loading
alongside `AGENTS.md`. Four probes, one marker per file: `AGENTS.md` alone was loaded;
`AGENTS.md` beside `CLAUDE.md` was not; `AGENTS.md` beside `.claude/CLAUDE.md` was not;
`AGENTS.md` beside `.claude/rules/x.md`, with no `CLAUDE.md`, loaded both. The eighth
round repeated the four probes against `2.1.284` and read the answer from the debug log
(`--debug-file`) rather than from the model, with the same four results: the built-in
`agents-md` plugin writes `no CLAUDE.md found; AGENTS.md loaded: <path>` when it takes the
fallback and nothing when a `CLAUDE.md` is there, and the `InstructionsLoaded` hook does
not fire for the `AGENTS.md` it loads, as documented below. It also ran the names the
first four probes had left on vendor documentation: `.claude/AGENTS.md` alone was loaded
as the fallback, a `CLAUDE.local.md` beside `AGENTS.md` was loaded and kept `AGENTS.md`
out, and `AGENTS.local.md` alone was not read. A subdirectory's `AGENTS.md` is loaded when
a file there is read and the subdirectory has no `CLAUDE.md` of its own (vendor docs).
Never read: `AGENTS.local.md`, `AGENTS.override.md` and anything under `.agents/`.

The behavior is a setting, **Project instructions** in `/config`, stored as
`pluginConfigs."agents-md@builtin".options.instructionFiles` in user, `--settings` or
managed settings and ignored in project and local settings (vendor docs). Values:
`claude-md-or-agents-md` (the default, the fallback above), `claude-md-and-agents-md`
(both, `CLAUDE.md` first, an `AGENTS.md` already imported or symlinked is not read twice),
`claude-md` (never `AGENTS.md`), `managed-only`. Where an `AGENTS.md` is read directly
rather than through an import, `InstructionsLoaded` hooks do not fire for it and
`--add-dir` directories do not contribute theirs. Older versions, a disabled built-in
`agents-md` plugin, and the first session after an upgrade from `2.1.276` or earlier read
`CLAUDE.md` only (vendor docs).

**What follows for compiled output:** every rule is in `AGENTS.md` and again in
`CLAUDE.md` or `.claude/rules/`, so Claude Code sees each rule twice in any session that
reads both: under `claude-md-and-agents-md`, or wherever `CLAUDE.md` is absent while
`AGENTS.md` and `.claude/rules/` are present (a clone that drops `CLAUDE.md` but keeps
`AGENTS.md` would be one). Under the default and with `CLAUDE.md` present, which every
compile produces, Claude Code does not read `AGENTS.md`.

### Codex: entry file

Walks from the project root down to the working directory, reading `AGENTS.override.md`
then `AGENTS.md` in every directory along the way, concatenating what it finds in
root-to-cwd order so closer-to-cwd content effectively overrides earlier guidance (vendor
docs). **Verified**: in a real run, Codex stated explicitly that `AGENTS.md` was "the only
repository file whose contents were supplied to me automatically at session start." Two
facts from the sixth round (**Verified (2026-09-25)**): `AGENTS.override.md` **replaces**
`AGENTS.md` in its directory rather than being read beside it, and
`project_doc_fallback_filenames` names files Codex reads only when `AGENTS.md` is absent
(`AGENTS.pod.md` was read with `AGENTS.md` removed and ignored with it present).
`.codex/AGENTS.md` inside a repository is not read. **All of it re-verified (2026-10-12)**
against `codex-cli 0.160.0`, through `codex debug prompt-input` alone: `AGENTS.override.md`
replacing `AGENTS.md`, the fallback file names, and neither `.codex/AGENTS.md`, `CLAUDE.md`
nor `GEMINI.md` being read. How much of the chain it reads is under "Codex: limits".

### Antigravity: entry file

`agy` reads `GEMINI.md` and `AGENTS.md` at the workspace root. **Verified, with a caveat
that applies to the workspace files only**: a bare `agy -p` invocation (no project set)
does not load those at all; `agy --new-project -p` (a real workspace) auto-loads both
`AGENTS.md` and `GEMINI.md`, injected into `<user_rules>`. Antigravity is a Go rewrite of
the retired Gemini CLI, which is why it inherited `GEMINI.md` and separately adopted
`AGENTS.md`. **Re-verified (2026-10-12)**, eighth round, `agy 1.3.3`, in signed-in
scratch homes: in a workspace `AGENTS.md`, `GEMINI.md` and an
`.agents/rules/` file with `trigger: always_on` were loaded and the same directory's file
without it was not, each answer naming the file in a `<RULE[path]>` tag. **The workspace
caveat above no longer holds for `AGENTS.md`**: a bare `agy -p` in a git working directory
loaded its `AGENTS.md` as well, tagged with its path, in both of two runs; `GEMINI.md` and
`.agents/rules/` were asked about with a workspace only. **`AGENTS.md` with a workspace
re-verified (2026-12-26)**, eleventh round, `agy 1.6.4`. Its global entry files, which do
not share the caveat, are under "Antigravity: machine-level paths".

### OpenCode: entry file

Reads every `AGENTS.md` from the working directory upward. **How far up depends on the home
directory, not on the repository alone** (**Verified (2026-12-27)**, twelfth round,
`opencode 2.0.28`, through the recorded request described below):

| Working directory | Read, from the working directory up to and including |
|---|---|
| below the home directory, in a git repository or not | the home directory |
| elsewhere, in a git repository | the repository's root |
| elsewhere, in no git repository | the working directory alone |

An `AGENTS.md` above the home directory was not read. The CLI's own code agrees: it stops at
the home directory where that contains the working directory, and at the project root
otherwise. So a file in a directory that merely holds several repositories, or in the home
directory itself, reaches every session below it. This document said before that the walk
ends at the project root. No earlier round had placed a file above one, so whether that was
true of an older version is not known.

**Since `opencode 2.x` that is all it reads** (**Verified (2026-10-12)**, eighth round,
`opencode 2.0.25`): a `CLAUDE.md` in a repository without an `AGENTS.md` reached no
request at all, where `AGENTS.md` did. The evidence is the request itself rather than a
self-report: OpenCode was given a provider whose base URL was a local endpoint that
records every request body, so the system prompt was read as sent. The CLI's own code
agrees, its instruction plugin looking for `AGENTS.md` and no other name. **Up to
`opencode 1.15.4` `CLAUDE.md` was read as a fallback**: in a repository `AGENTS.md` was
injected into context before any tool use and `CLAUDE.md` was not loaded because
`AGENTS.md` was present (**Verified**). Either way OpenCode never sees both; what 2.x
removed is the case where `AGENTS.md` is missing and `CLAUDE.md` used to stand in for it.
The same holds at the machine level ("OpenCode: machine-level paths").

### Entry files: convergence

Codex, Antigravity, and OpenCode all read `AGENTS.md` directly; Claude Code reads it only
where no `CLAUDE.md` exists, and otherwise needs a symlink or import to see the same
content. `AGENTS.md` is therefore the one file that reaches every provider in a repository
with nothing else in it. It is not a file Claude Code reads beside its own: a repository
that also has a `CLAUDE.md` gets one or the other, by default the `CLAUDE.md`. How far above
the working directory the search goes differs too: Codex stops at the project root (vendor
docs), OpenCode at the home directory where the repository lies below it ("OpenCode: entry
file"), and where Antigravity stops was never asked. How much of
`AGENTS.md` each provider takes is under "Limits: convergence".

## Rules directories

A directory a CLI loads rule files from at session start, beside its entry file, one file
per rule and with no reference from the entry file required.

### Claude Code: rules directory

Every file under `.claude/rules/*.md` without `paths:` frontmatter, loaded in full with the
same priority as `CLAUDE.md`, on its own, with no reference from `CLAUDE.md` required
(vendor docs, **verified**). It keeps loading beside an `AGENTS.md` read as the fallback
("Claude Code: entry file"). Rules can carry `paths:` frontmatter to scope them to matching
files, a mechanism no other CLI here has an equivalent of. **Re-verified (2026-10-12)**
with the `InstructionsLoaded` hook described under "Claude Code: entry file", which named
`.claude/rules/*.md` in a repository from its own fixture.

### Codex: rules directory

None. `AGENTS.md` is the only repository file Codex supplies automatically ("Codex: entry
file"), and `.agents/rules/` inside a repository is not read (**Verified (2026-09-25)**,
sixth round; **re-verified (2026-10-12)** against `codex-cli 0.160.0`, through
`codex debug prompt-input`).

### Antigravity: rules directory

**`.agents/rules/*.md`** (**Verified (2026-09-25)**, sixth round): a file there is loaded
at session start when its frontmatter says `trigger: always_on` (three such files, all
loaded) and not otherwise (the same file without frontmatter, not loaded, twice). It reads
`.agents/rules/` and `AGENTS.md` together and deduplicates by path only, so a rule in both
is seen twice; a `.agents/rules.json` with `exclude: ["AGENTS.md"]` did not change that. A
custom agent role selected with `--agent` was discovered but loaded no workspace rule at
all, `AGENTS.md` included, so it is not a way to select rules. `.agents/workflows/` is
deprecated in favour of skills by the CLI's own migration skill. **Re-verified
(2026-10-12)**, eighth round, `agy 1.3.3`, with a workspace: the file with
`trigger: always_on` was loaded and the same directory's file without it was not
("Antigravity: entry file"). A file with it, and `AGENTS.md` holding the same rule beside
it, were both sent in the eleventh round too (**re-verified (2026-12-26)**, `agy 1.6.4`).
How many rule files it takes is under "Antigravity: limits";
its global twin is under "Antigravity: machine-level paths".

### OpenCode: rules directory

None. `AGENTS.md` is all OpenCode reads ("OpenCode: entry file").

### Rules directories: convergence

There is none. Two of the four have a rules directory, Claude Code `.claude/rules/` and
Antigravity `.agents/rules/`, which loads only a file declaring `trigger: always_on`;
Codex and OpenCode have none, so for them the entry file is the whole of what they load.
Claude Code reads nothing under `.agents/` ("Claude Code: entry file"). So the four split
into two shapes: an entry file plus a directory, and an entry file alone.

## Limits

How much of an entry file or a rules directory a CLI reads before it stops.

### Claude Code: limits

Loaded in full ("Claude Code: entry file", "Claude Code: rules directory"); no limit has
been measured. Target under 200 lines for `CLAUDE.md`; longer files reduce adherence, not
just cost more context (vendor docs).

### Codex: limits

**It stops reading at 32 KiB** (**Verified (2026-09-25)**, sixth round, three identical
runs of `codex debug prompt-input` against an 83 KB `AGENTS.md` with a marker every 4 KB):
the text is cut mid-word at byte 32,768 with no notice, and the limit is a total over the
root-to-cwd chain rather than per file (a 20 KB root plus a 20 KB nested file lost the tail
of the nested one). It is `project_doc_max_bytes`, lifted by
`-c project_doc_max_bytes=262144` or by `~/.codex/config.toml`, and not by a
`.codex/config.toml` inside the repository, which was tried and ignored. **Re-verified
(2026-10-12)** against `codex-cli 0.160.0`, through `codex debug prompt-input` alone: the
cut at byte 32,768 and its lift by `-c project_doc_max_bytes=262144` (all 21 markers of the
83 KB file arrived), the limit being a total over the chain (a 20 KB root and a 20 KB
nested file lost the nested file's tail again), and a `.codex/config.toml` in the
repository being ignored.

### Antigravity: limits

Its own documentation, the built-in `agy-customizations` skill, names the limits and the
sixth round (**Verified (2026-09-25)**) measured them: **24 KB per rule file**, `AGENTS.md`
included (a 42 KB file was cut after its 22 KB marker in both locations), and an always-on
**budget of 20,000 tokens**, about 60 KB (of six 20 KB rules the last three were loaded),
beyond which a rule is demoted to a path the agent can open. The eighth round did not
re-measure either, so both stand as the sixth round measured them.

### OpenCode: limits

Not measured. No round recorded a measurement of how much of `AGENTS.md` OpenCode reads,
so no limit is known; that is the absence of a finding rather than a measured absence.

### Limits: convergence

`AGENTS.md` is not the one file that can carry every rule: Codex takes 32 KiB of it unless
configured otherwise and Antigravity 24 KB, where the projects this tool serves hold 47 to
153 KB of rules. What follows for the tool is ADR-011.

## Skills

A procedure invoked when its description matches the task.

### Claude Code: skills

`.claude/skills/*/SKILL.md`. **Verified**: name and description are visible in context
from the start (a skill "announcement"), but the file's body loads only once the skill is
actually invoked. A skill that declares no `description` is listed with "the first
non-empty line of the markdown content" instead (vendor docs, read 2026-10-15, never
fixtured). Does not discover any other provider's skill directory. **Re-verified
(2026-10-12)** with `claude 2.1.284`, and deterministically: the `init` event of
`claude -p --output-format stream-json --verbose` lists every skill, subagent type and
slash command the session has, and it is emitted before the CLI checks for credentials, so
a scratch home needs none. It listed the probe skill for `.claude/skills/` and for no
other skill directory.

### Codex: skills

A shipped Skills system (not just a described successor to the older `~/.codex/prompts/`
custom prompts, which still exist separately), at `.agents/skills/` in a repository, vendor
docs; its user and admin locations are under "Codex: machine-level paths". **Verified**: in
a real run, Codex recognized and used a matching skill unprompted, based on its
description, before opening the file's body, confirming both the discovery path and the
relevance-triggered (not session-start) loading model. Codex's own docs claim a skill
authored this way "works in Codex, Claude Code, Gemini CLI, Cursor, and GitHub Copilot
without modification." **Verified false for Claude Code specifically**: Claude Code never
discovered `.agents/skills/` in testing, in any listing, only found by actively searching
the whole repository. **Re-verified (2026-10-12)** against `codex-cli 0.160.0`, which
labels each skill with its root in `prompt-input`: `.agents/skills/` is read, and neither
`.claude/skills/` nor `.opencode/skills/` is. **Since then the list has lost its
descriptions** (**Verified (2026-12-24)**, tenth round, `codex-cli 0.179.0`): each skill is
rendered as its name and its file alone, for the CLI's own skills as well.

**It does not deduplicate by name** (**Verified (2026-12-24)**, tenth round,
`codex-cli 0.179.0`): a skill in a repository's `.agents/skills/` and one of the same name
and other content in `~/.agents/skills/` were both listed, each with its own file, in five
of five runs. Which of the two the model opens was not asked.

**A skill is kept out of the list by a file beside it, not by its frontmatter** (**Verified
(2026-12-27)**, twelfth round, `codex-cli 0.179.0`). With
`policy.allow_implicit_invocation: false` in the skill's `agents/openai.yaml`
(`experiments/machine-skill-openai-policy`) Codex left the skill out of its prompt, whether
or not the frontmatter carried `disable-model-invocation: true`; with that frontmatter field
alone the skill was listed ("Skills: frontmatter beyond name and description"). Naming a
skill as `$<name>` in the prompt put its body into the request in every one of these cases,
so a skill left out of the list can still be invoked by name.

**It searches `~/.agents/skills/` recursively and skips dot directories** (**Verified
(2026-12-27)**, twelfth round, `experiments/machine-skill-nested`): a skill three levels
down and one inside another skill's directory were listed, one in `.trash/` was not. The
repository's `.agents/skills/` was not asked.

### Antigravity: skills

Project-scoped `.agents/skills/`, beside a plugin architecture and a global directory
("Antigravity: machine-level paths"). A skill auto-converts into a slash command
("Antigravity: commands"). **Verified**: with a real workspace set, `.agents/skills/` name
and description were listed automatically at session start, body on-demand, the same
progressive-disclosure shape as Claude Code's. `.agents/skills/` with a workspace
**re-verified (2026-10-12)**, eighth round, `agy 1.3.3`, and again **(2026-12-26)**,
eleventh round, `agy 1.6.4`, whose request lists each skill with its name, its file and its
description.

**Between a repository and the machine the repository wins** (**Verified (2026-12-26)**,
eleventh round, `agy 1.6.4`): of one skill compiled with different content for both, to
`.agents/skills/` and `~/.gemini/config/skills/`, the repository's copy was the one listed
in five of five runs, and the machine-level copy was not listed at all. With the
repository's copy deleted, the machine's was listed in five of five.

### OpenCode: skills

`.opencode/skills/`, and, per vendor docs, also `.claude/skills/` and `.agents/skills/`
(project-level); the global equivalents are under "OpenCode: machine-level paths".
**Verified, after two attempts**: a compound probe's summary initially seemed to show
`.claude/skills/` missing from the injected skills list; a clean, isolated retest (one
repository, one `.claude/skills/<name>/SKILL.md`, nothing else, asking OpenCode to list its
context with no tool call) showed it present, alongside the entire machine-level
`~/.claude/skills/` catalog. The first result is attributed to the model misreporting its
own context under a noisier, compound scenario, not a real gap. Lesson carried into how
this document's claims are tested: prefer an isolated, single-variable probe over a
compound one whenever introspection is involved, self-reports are not fully reliable under
noise.

**Up to `opencode 1.15.4` it deduplicated by name, and which copy survived was not
deterministic** (**Verified (2026-09-25)**, correcting the 2026-09-23 round). One skill
written to both `~/.claude/skills/` and `~/.agents/skills/`, which is exactly what this
tool's machine-level mapping produces, is listed once. The fourth round saw that one copy
come out of `~/.agents/skills/` and recorded it as the rule; the fifth round gave the two
copies different descriptions (`experiments/skill-both-distinct`) so the survivor could be
told apart, and over ten identical runs the `~/.agents/skills/` copy won seven times and the
`~/.claude/skills/` copy three. The same fixture used as a repository gave the same split
between `.agents/skills/` and `.claude/skills/`. So OpenCode read whichever copy its scan
finished with, and anything written for OpenCode has to be in both.

**`opencode 2.x` removed `opencode debug skill`**, and with it `opencode agent list` and
`opencode debug agent`. **The listing that replaces it is `opencode api skill.list`** (with
`agent.list` and `command.list` beside it), run against an `opencode serve` started in the
scratch home: every skill comes back with its `path`, the file it was read from, and no
model is involved. Four things a probe has to get right. The server prints a password at
each start, which `opencode api` needs as `OPENCODE_PASSWORD`. Each call names the
workspace with `--param location[directory]=<path>`. The lists fill asynchronously after
the server starts and the first answers can be empty, so a probe polls until the built-in
entries (the `OpenCode` skill, the `Build` agent) are present and three reads in a row
agree; two empty reads agree as well. And `opencode api` connects to the background service
by default, which on a workstation is the live one, so a probe passes `--server` with its
own scratch server or uses `--standalone`. Every path above **re-verified with it
(2026-10-12)**, `opencode 2.0.25`: `.agents/skills/`, `.claude/skills/` and
`.opencode/skills/` in a repository. **The duplicate is no longer resolved at random**:
over ten runs at each level the `.agents/skills/` copy of `experiments/skill-both-distinct`
won every time, and the CLI's discovery code walks `.claude`, then `.agents`, then
`.opencode`, a later directory replacing an earlier one. That is a property of one version,
so the conclusion above stands: anything written for OpenCode has to be in both.
**Between a repository and the machine the repository wins** (**Verified (2026-12-24)**,
tenth round, `opencode 2.0.28`): of one skill compiled with different content for both, to
`.agents/skills/` and `.claude/skills/` in each, the repository's `.agents/skills/` copy was
the one listed in five of five runs, and the machine-level copy was not listed at all.

**Every skills directory is searched recursively, dot directories included** (**Verified
(2026-12-27)**, twelfth round, `opencode 2.0.28`, `experiments/machine-skill-nested` copied
into each of the six: `.claude/skills/`, `.agents/skills/` and `.opencode/skills/` in a
repository, `~/.claude/skills/`, `~/.agents/skills/` and `~/.config/opencode/skills/`). A
skill directly in the directory, one three levels down, one inside another skill's directory
and one in `.trash/` were all in the catalogue, and all sent to the model. So whatever else
keeps a `SKILL.md` anywhere below such a directory, another application's synchronised
skills or deleted ones kept for later, offers it to OpenCode as well. Earlier rounds placed
skills directly in the directory only.

### Skills: convergence

`.agents/skills/` is read by Codex, Antigravity, and OpenCode; Claude Code never reads it,
confirmed by direct testing, not merely undocumented. No provider tested loads a skill's
body automatically, only its name and description, regardless of which directory convention
is in play. A path written as `<directory>/<name>/SKILL.md` is where a skill belongs, not
the only place one is found: OpenCode searches everything below each of its directories, and
Codex, asked about `~/.agents/skills/` only, all but the dot directories ("OpenCode:
skills", "Codex: skills"). The machine level converges less, and differently ("Machine-level
paths: convergence").

### Skills: frontmatter beyond name and description

**Frontmatter beyond `name` and `description` is tolerated by all four, and interpreted by
more than one** (**Verified (2026-09-25)**, fifth round). Every provider here requires only
`name` and `description` of a skill, and each vendor documents further fields of its own:
Claude Code's `allowed-tools`, `disable-model-invocation`, `argument-hint` and
`user-invocable`, OpenCode's `license`, `compatibility` and `metadata`. What matters to
anybody writing one file for several readers is what a reader does with a field it does not
define:

| Probe (one skill per row) | Claude Code | Codex | Antigravity | OpenCode |
|---|---|---|---|---|
| a key no provider defines (`x-totally-made-up`) | listed | listed | listed | listed |
| a nested `metadata:` map | listed | listed | listed | listed |
| `allowed-tools`, `license`, `argument-hint` | listed | listed | listed | listed |
| `disable-model-invocation: true` | hidden from the model | listed | **hidden from the model** | in the catalogue, **hidden from the model** |

**The Codex and OpenCode columns were re-run (2026-12-27)**, twelfth round,
`codex-cli 0.179.0` and `opencode 2.0.28`, against `experiments/frontmatter-skill-variants`,
and one cell changed: OpenCode keeps a skill carrying `disable-model-invocation: true` in
its catalogue, where `opencode api skill.list` marks it `autoinvoke: false`, and leaves it
out of the list it sends to the model. For `opencode 1.15.4` only the catalogue had been
read, so whether that version sent it is not known. Codex ignores the field and lists the
skill; what it honours instead is a file beside the skill ("Codex: skills").

A skill that stands in for a command is treated the same way (**Verified (2026-12-27)**,
twelfth round, with the compiled output of `experiments/round/fixtures/`): Codex lists such
a skill at both levels, since the frontmatter field is all it carries, and OpenCode keeps it
from the model while its own command of that name stays in `command.list`.

In the fifth round Codex and OpenCode were read deterministically, `codex debug
prompt-input` and `opencode debug skill` against `experiments/machine-skill-foreign`, a
skill carrying all of the above at once. For those two "listed" means the skill is in the
model-visible prompt for Codex and in the loaded catalogue for OpenCode. Antigravity has no
skill listing, so it was asked, against the four single-key variants in
`experiments/frontmatter-skill-variants` with a real workspace, and it named three of them.
The missing one was then isolated: the `disable-model-invocation` variant alone was not
listed, and the identical file with that one line deleted was. So Antigravity honours a
field its own documentation does not mention, the same way Claude Code does. Claude Code's
column rests on an installed set of skills rather than a fixture: one declares `when`,
`uses`, `agents` and `invocable`, none of which Claude Code defines, and a session lists it
among its skills, while every skill there declaring `disable-model-invocation: true` is
absent from that list.

The consequence is for a file several providers share. Nothing a reader does not understand
breaks it, but a field one provider defines can change another's behaviour: a
`disable-model-invocation: true` meant for one reader of `.agents/skills/` hides the skill
from Antigravity and OpenCode as well, and not from Codex. This table was not re-run in the
eighth round. The eleventh agrees with its last row for Antigravity ("Antigravity:
commands").

## Commands

Explicitly invoked by name.

### Claude Code: commands

`.claude/commands/*.md`, invoked as `/name`. **Verified**: a command only shows up as a
name plus description in an injected command list; the file's full body is not preloaded
(in one test it leaked into view only because the entire body happened to be identical to
the description shown in that list, an artifact of that specific file, not a general
guarantee). A command file "supports the same frontmatter" as a skill, apart from `name`
and `paths`, so a command without a `description` is listed the same way (vendor docs,
read 2026-10-15, never fixtured). **Re-verified (2026-10-12)**, `claude 2.1.284`, from the
`slash_commands` of the `init` event ("Claude Code: skills") rather than a self-report:
the probe command for `.claude/commands/`, and none for OpenCode's command directory.

### Codex: commands

Not a separate mechanism. A skill file ("Codex: skills") auto-converts into a slash command;
there is no second file to author for the same content (vendor docs, not re-run in the
eighth round).

### Antigravity: commands

Same fusion as Codex: a skill auto-converts into a slash command. **Verified (2026-12-26)**,
eleventh round, `agy 1.6.4`: a prompt of `/<name>` put the body of that skill and the path of
its file into the request, for one in `.agents/skills/` and one in
`~/.gemini/config/skills/`. Both carried `disable-model-invocation: true` and were missing
from the list of skills the model is shown ("Skills: frontmatter beyond name and
description"), so the field hides a skill from the model and not from the user.

### OpenCode: commands

`.opencode/commands/*.md`, a mechanism kept separate from Skills (vendor docs).
**Verified**: on-demand only, not auto-loaded, consistent with Claude Code's Commands
behavior. **Re-verified (2026-10-12)**, `opencode 2.0.25`, through
`opencode api command.list` ("OpenCode: skills"): `.opencode/commands/` is read, Claude
Code's `.claude/commands/` is not.

### Commands: convergence

**Consequence for anyone authoring content**: modeling "Commands" as a fully independent
fourth artifact, symmetric across all four providers, would mean authoring the same content
twice for Codex and Antigravity, where one skill file already serves both purposes.

Where Commands are a mechanism of their own, a command's body is not loaded until it is
invoked, verified for both ("Claude Code: commands", "OpenCode: commands"); for Codex and
Antigravity a command is a skill ("Skills: convergence").

## Subagents

A distinct persona/config the main agent can delegate a sub-task to.

The **project-level** path claims below were re-tested on 2026-09-13 for AINST-11, one
isolated fixture per candidate path, all four CLIs run against each of them (third round
under "Empirical verification"). Every **Verified (2026-09-13)** mark below comes from that
round, as does the correction to Codex; the undated **Verified** marks are the first round's
and cover progressive disclosure rather than discovery paths. The global and personal paths
are under "Machine-level paths".

### Claude Code: subagents

`.claude/agents/*.md`. **Verified**: same progressive-disclosure shape as Skills, name and
description visible upfront, body on invocation. **Verified (2026-09-13)** as the only one
of the four fixtured project paths it reads: against the `.claude/agents/` fixture the probe
agent appeared among the Agent tool's `subagent_type` values; against the other three
fixtures the identical question returned the same five types it already had and nothing
else. **Re-verified (2026-10-12)**, `claude 2.1.284`, from the `agents` of the `init` event
("Claude Code: skills"), which made the question asked of the model in the third round
unnecessary: the probe agent appeared for `.claude/agents/` and for none of the other
fixtures.

### Codex: subagents

**No file-based subagent definitions inside a repository**, in `codex-cli 0.151.0`. Vendor
docs describe TOML definitions at `~/.codex/agents/` (personal) and `.codex/agents/`
(project), each requiring `name`, `description`, `developer_instructions`, plus built-in
`default`, `worker` and `explorer` agents, and hybrid delegation (an `/agent` command or a
prompt, automatic when `AGENTS.md` or a skill requests it). **Verified false for this
version**: a `.codex/agents/<name>.toml` fixture carrying exactly those three fields was
not discovered, `codex debug prompt-input` rendered no agents block for it, and asked
directly the CLI reported "only generic or built-in agents exist", naming none of the
three documented built-ins. Re-running with `--enable multi_agent_v2` (a stable-stage
feature that is off by default here) changed nothing. **The personal path is a different
answer**, and in `codex-cli 0.156.1` it is yes ("Codex: machine-level paths"). **A
malformed file of the kind described there, placed at the project `.codex/agents/`,
produces no warning at all**, so the split between the two paths is a finding rather than
a version difference, and the 2026-09-13 project result stands; **re-verified
(2026-10-12)** against `codex-cli 0.160.0`. Alongside the personal definitions
`codex-cli 0.156.1` has anonymous delegation (**Verified (2026-09-23)**), this part read
straight out of `prompt-input` rather than from any self-report: `spawn_agent`,
`followup_task`, `send_message`, `wait_agent`, `interrupt_agent` and `list_agents` over a
team of agents that are equally capable, get a name only when spawned, and fill four
concurrency slots.

### Antigravity: subagents

Plugin bundles carry an `agents/` subdirectory holding subagent definition templates; a
project-scoped equivalent exists at `.agents/agents/<name>/agent.md`. Managed via a
dedicated `/agents` CLI command (vendor docs). **Verified**: with a real workspace, name and
description were listed automatically, body on-demand, same shape as Skills. **Verified
(2026-09-13)** as the only one of the four fixtured project paths it reads, and with the
workspace caveat reproduced exactly: bare `agy agent` lists nothing in any of the four
fixtures, `agy --new-project agent` lists the probe agent in the `.agents/agents/` fixture
and nothing in the other three. **Re-verified (2026-10-12)**, `agy 1.3.3`, through
`agy agent`, which needs no credentials: `.agents/agents/` with `--new-project` only.
**`.agents/agents/` with `--new-project` re-verified (2026-12-26)**, eleventh round,
`agy 1.6.4`, through `agy agent` and in the request, which carried the subagent's name and
description and not its body. Its global directories are under "Antigravity: machine-level
paths".

### OpenCode: subagents

Two built-in primary agents (`Build`, full access; `Plan`, restricted/approval-gated) and,
in `opencode 2.x`, two built-in subagents (`General`, full-access parallel worker;
`Explore`, read-only file finder), invocable automatically by a primary agent or manually
via `@mention`; `opencode 1.x` had a third, `Scout`, for read-only external-docs and
dependency research. Custom subagents are markdown files at `.opencode/agents/` (project,
**Verified (2026-09-13)**), the global path being under "OpenCode: machine-level paths";
the filename becomes the agent name. The project path is the gap the first round left
open: `opencode agent list` showed `probe-sa-opencode (subagent)` alongside the built-ins
for the `.opencode/agents/` fixture and only the built-ins for the other three, and
`opencode debug agent probe-sa-opencode` resolved the name from the filename and the
file's body into the agent's `prompt`, as documented. `.opencode/agent/` (singular) is an
accepted alias (vendor docs, from the CLI's own built-in configuration skill), **verified
(2026-10-12)** with `experiments/probe-subagent-opencode-singular`. **The `.claude/`
compatibility that holds for Skills does not extend to Subagents**: the `.claude/agents/`
fixture produced no entry, though `.claude/skills/` is read ("OpenCode: skills"). **All of
it re-verified (2026-10-12)** with `opencode 2.0.25`, whose `opencode api agent.list`
replaces `opencode agent list` ("OpenCode: skills"): `.opencode/agents/` and
`.opencode/agent/` are read, as `mode: subagent`, and neither `.claude/agents/` nor
`.agents/agents/` is.

### Subagents: convergence

**There is none for Subagents.** Of the four project-level paths tested, four providers gave
four different answers, which is the opposite of the Skills result and the reason this was
worth testing rather than assuming. Antigravity read only `.agents/agents/`; OpenCode only
`.opencode/agents/`, and specifically not `.agents/agents/`; Claude Code only
`.claude/agents/`; Codex read no subagent file at all. So the `.agents/` namespace is an
Antigravity-only project path here, not a shared one, and `.agents/agents/` buys exactly one
provider where `.agents/skills/` buys three.

**What does converge is the loading shape, where it was checked.** For Claude Code and
Antigravity a subagent's name and description are visible from the start and its body
loads only on invocation, the same progressive disclosure as Skills ("Claude Code:
subagents", "Antigravity: subagents"); no provider tested loads a subagent's body at
session start. For Codex and OpenCode the question was not asked.

## Machine-level paths

What each CLI reads outside any repository: global entry files, rules directories, skills,
commands and subagents. Most of the global and personal skill, command and subagent paths,
deliberately out of the third round's scope, were fixtured the same way on 2026-09-23 for
AINST-19 and carry a **Verified (2026-09-23)** mark; a path a later round established, and
every global entry file and rules directory, names its own round. They did not simply
confirm the project result one directory up: Codex reads a personal subagent file although
it reads no project one, and Antigravity has a global directory outside the plugin
architecture its documentation describes.

Every path below is named at its default location. Where a CLI reads its whole directory
from somewhere else once a variable of its own is set, its section says so under
**Directory location**, from the ninth round; the comparison is under "Machine-level
paths: convergence".

### Claude Code: machine-level paths

**Entry file and rules directory.** It auto-loads `~/.claude/CLAUDE.md` and every
`~/.claude/rules/*.md` at the machine level, **verified (2026-09-12)**: a distinct marker
was put in each of the two files, `claude -p` was run in a directory holding no
instruction file of its own, and it reported both, each labelled with the absolute path it
came from, and reported no marker from any other rules file. That separates the auto-load
from any other route into a session's context, a `SessionStart` hook among them. The
`paths:` frontmatter filtering ("Claude Code: rules directory") was not tested at the
machine level and no claim is made about it there. **Re-verified (2026-10-12)** with the
`InstructionsLoaded` hook described under "Claude Code: entry file", which named
`~/.claude/CLAUDE.md` and `~/.claude/rules/*.md`, each from its own fixture, and nothing
from any other provider's global file. No machine-level `AGENTS.md` is documented, and
none was tested.

**Skills.** Its machine-level `~/.claude/skills/` is **Verified (2026-09-23)**, the fourth
round: against a scratch home holding that one fixture, the probe skill was listed among the
skills the session reported having, and against the `~/.agents/skills/`,
`~/.gemini/antigravity-cli/skills/` and `~/.codex/skills/` fixtures the same question
returned only the skills the CLI itself ships. So the machine-level directory behaves like
the project one, including the refusal to look in anyone else's. **Re-verified
(2026-10-12)** from the `init` event ("Claude Code: skills"): it listed the probe skill for
`~/.claude/skills/` and for no other skill directory.

**Commands.** The machine-level `~/.claude/commands/` is **Verified (2026-09-23)**: a
command placed there and nowhere else was listed, with its description, among the slash
commands the session reported having, ahead of the ones the CLI ships. That closes the one
machine-level path this repository had no evidence for at all, not even incidental.
**Re-verified (2026-10-12)** from the `slash_commands` of the `init` event: the probe
command for `~/.claude/commands/`, and none for OpenCode's command directories.

**Subagents.** Its machine-level `~/.claude/agents/` is **Verified (2026-09-23)** and
behaves the same way as the project path, by the same contrast: the probe agent appeared
among the `subagent_type` values for that fixture and for none of the four other
machine-level subagent fixtures, `~/.agents/agents/` included. So Claude Code reads its
own global subagents directory and nobody else's, which is what the tool's machine-level
mode assumed (`docs/REQUIREMENTS.md` FR-9, ADR-003). **Re-verified (2026-10-12)** from the
`agents` of the `init` event, which made the question asked of the model in the fourth
round unnecessary: the probe agent appeared for `~/.claude/agents/` and for none of the
other fixtures.

**Directory location.** **`CLAUDE_CONFIG_DIR` replaces `~/.claude` as a whole**
(**Verified (2026-10-15)**, ninth round, `claude 2.1.299`, `experiments/machine-dir-claude`):
with the variable pointing at a directory holding a `CLAUDE.md`, a `rules/` file, a skill,
a command and a subagent, the `init` event listed that skill, command and subagent and none
of those in `~/.claude`, and the `InstructionsLoaded` hook named that directory's
`CLAUDE.md` and rules file and nothing from `~/.claude`. Without the variable, the same
home gave the `~/.claude` fixture's files alone.

### Codex: machine-level paths

**Entry file.** Its global file is `~/.codex/AGENTS.md`, **Verified (2026-09-25)**, fifth
round, offline and without a self-report: `codex debug prompt-input`, in a scratch home
holding that one file (`experiments/machine-rules-codex`), renders its content under an
`# AGENTS.md instructions` block, and the same marker placed in `~/.agents/AGENTS.md`
instead (`experiments/machine-rules-agents`) does not appear. Until then this document
said that no global convention was confirmed, which was true of the evidence, never of the
CLI: nobody had run it. **Re-verified (2026-10-12)** against `codex-cli 0.160.0`: the
global file and not `~/.agents/AGENTS.md`. The limit under "Codex: limits" was measured on
the repository's `AGENTS.md` chain; how much of the global file Codex reads was not
measured.

**Skills.** `~/.agents/skills` (user) and `/etc/codex/skills` (admin), vendor docs. The
user-level `~/.agents/skills` is **Verified (2026-09-23)**, offline and without a
self-report: `codex debug prompt-input` renders the probe skill's name and description in
the skills block, under a root it labels `~/.agents/skills`. The same run shows a second
root nothing had written down here, `~/.codex/skills`, where the CLI also unpacks the skills
it ships; a fixture placed there is read as well. This tool writes only the first, because
one of them already reaches Codex and a second copy would duplicate a skill inside one
provider. **Re-verified (2026-10-12)** against `codex-cli 0.160.0`: `~/.agents/skills` and
`~/.codex/skills` are read, and neither Antigravity directory is. `/etc/codex/skills` and
the older `~/.codex/prompts/` were never fixtured.

**Subagents.** **The personal path is read, in `codex-cli 0.156.1`** (**Verified
(2026-09-23)**), unlike the project one ("Codex: subagents"). `~/.codex/agents/` is read,
the documented three fields are exactly what it validates, and the evidence is the CLI's own
error rather than a self-report: a deliberately malformed file there produces `warning:
Ignoring malformed agent role definition: failed to parse agent role file at
~/.codex/agents/broken.toml`, and one missing a field produces `must define
developer_instructions`. Two further details of this version: `multi_agent` is a stable
feature and on by default, where the third round had to enable `multi_agent_v2` by hand, and
a well-formed personal definition does reach the model as a delegation target, though only
the first of two runs named it while both named the three documented built-ins. Its
`prompt-input` is unchanged by the fixture either way, which is the same limit the third
round hit: agent definitions travel as tool schemas, and that command renders the prompt.
**It now renders the tools too** (**Verified (2026-12-24)**, tenth round,
`codex-cli 0.179.0`): the compiled definition appeared by name and description among the
`Available roles` of the delegation tool, so one offline command answers for subagents as
well. The warning about a malformed file still comes, but `codex exec` in a home without
credentials now stops at `Not logged in` before it, unless a model provider is configured;
one pointing at a local endpoint is enough.
**What this changes for `agent-instructions`**: a Subagent fragment has a Codex artifact at
machine level, TOML with a `developer_instructions` field where every other rendering is
Markdown with frontmatter. AINST-19 recorded that as a decision rather than a path
correction, and AINST-23 took it: `compile --machine` writes it (ADR-005, as amended).

**What that file tolerates was settled the same way (Verified (2026-09-25))**, with the four
definitions in `experiments/machine-subagent-codex-rendering` in one scratch home. A body
written as a TOML literal multi-line string (`'''`), one written as an escaped basic
multi-line string (`"""`) because it contains `'''`, and a definition carrying a
`[mcp_servers.<name>]` table after the three required fields were all accepted without a
warning. **An unknown key is not tolerated**: a definition carrying one produces
``warning: Ignoring malformed agent role definition: failed to deserialize agent role file
at ~/.codex/agents/probe-unknown.toml: unknown field `totally_made_up` ``, and the whole
agent is dropped. That is the opposite of every skill reader ("Skills: frontmatter beyond
name and description"), and it holds only for this file: Codex listed a skill carrying seven
keys it does not define. Up to `codex-cli 0.160.0` the warnings printed from `codex exec` in
a scratch home without credentials; what they need since is said above. **The split re-verified
(2026-10-12)** against `codex-cli 0.160.0` with the same malformed-file probe: a broken file
at `~/.codex/agents/` is named in a warning, and one at the project `.codex/agents/`, at
`~/.agents/agents/` or in any other subagent directory this document names, at either level,
produces none.

**Directory location.** **`CODEX_HOME` replaces `~/.codex`**, and leaves `~/.agents`
where it is (**Verified (2026-10-15)**, ninth round, `codex-cli 0.160.0`,
`experiments/machine-dir-codex`): with the variable set, `codex debug prompt-input`
rendered the `AGENTS.md` in that directory and not `~/.codex/AGENTS.md`, listed
`$CODEX_HOME/skills` as the root of the skills the CLI ships, and still listed the probe
skill under `~/.agents/skills`; a malformed file in `$CODEX_HOME/agents/` drew the
warning described above, and one in `~/.codex/agents/` drew none. Without the variable the
`~/.codex` fixture's file and warning came instead.

### Antigravity: machine-level paths

**Entry files.** A global `~/.gemini/GEMINI.md` and, found in the eighth round, three more:
`~/.gemini/AGENTS.md`, `~/.gemini/config/GEMINI.md` and `~/.gemini/config/AGENTS.md`. The
global `~/.gemini/GEMINI.md` is **verified separately (2026-09-12)** and does not share the
workspace caveat of "Antigravity: entry file": it was injected under a `<RULE[user_global]>`
tag both with a real workspace and on a bare `agy -p`, in a probe directory holding no
instruction file of its own. **Re-verified (2026-10-12)**, eighth round, `agy 1.3.3`, in
scratch homes: four entry files are loaded, each from its own fixture and each tagged
`user_global`: `~/.gemini/GEMINI.md`, `~/.gemini/AGENTS.md`, `~/.gemini/config/GEMINI.md`
and `~/.gemini/config/AGENTS.md`. The CLI's own documentation names `~/.gemini/config/` as
its global location. **`~/.gemini/GEMINI.md` re-verified (2026-12-26)**, eleventh round,
`agy 1.6.4`, still tagged `user_global`.

**Rules directory.** **The global twin of the rules directory is `~/.gemini/config/rules/`**
(**Verified (2026-09-26)**, on this machine rather than in a scratch home, since `agy` would
not run unauthenticated there, which its LLM gateway has changed, "Running a round"): an
always-on rule placed at `~/.gemini/config/rules/` was listed by a session in an empty
workspace, and one placed at `~/.gemini/antigravity-cli/rules/` beside the global skills and
agents directories was not. Both probe files were removed afterwards. **Re-verified
(2026-10-12)**: globally `~/.gemini/config/rules/` is loaded and
`~/.gemini/antigravity-cli/rules/` is not. The former **re-verified (2026-12-26)**, eleventh
round, `agy 1.6.4`.

**A scratch home is not neutral for agy**: on its first start, unless
`~/.gemini/config/.migrated` exists, it moves `~/.gemini/antigravity-cli/skills/`,
`agents/` and `rules/` into `~/.gemini/config/` and leaves symlinks in their place, so a
rule placed in the old directory is then read from the new one. Every workstation carries
that marker once agy has run, so every machine-level probe of the eighth round seeded an
empty one; without it the old directories look read.

**Skills.** Within its plugin architecture
(`~/.gemini/antigravity-cli/plugins/<name>/skills/`, vendor docs, never fixtured), plus a
global `~/.gemini/config/skills/`, which replaced `~/.gemini/antigravity-cli/skills/`. The
global `~/.gemini/antigravity-cli/skills/` was **Verified (2026-09-23)**: the probe skill
was listed beside the two the CLI ships, with no workspace and no `--new-project`, which
is worth noting because a workspace is exactly what the project-level path needed. Against
the other three machine-level skill fixtures the same question returned the two shipped
skills and nothing else, so it reads no other provider's global directory. **Corrected
(2026-10-12)**, eighth round, `agy 1.3.3`: **the global skills directory is
`~/.gemini/config/skills/`**, and `~/.gemini/antigravity-cli/skills/` as a directory of
its own is not read once agy has migrated, which it records in
`~/.gemini/config/.migrated`. Against a home holding that marker, with the old path a real
directory, the probe skill in `~/.gemini/config/skills/` was listed in both of two runs
and the one in `~/.gemini/antigravity-cli/skills/` in neither, which is what AINST-42 had
seen with `agy 1.2.11` on the MacBook, where the old path was a real directory. Only
while the symlink agy's migration leaves behind is in place does a file written to the old
path land in, and get read from, `~/.gemini/config/skills/`. Without the marker agy
migrates the old directory on its first start (above), which is how a fresh scratch home
still appears to read it. `~/.agents/skills/`, `~/.claude/skills/` and `~/.codex/skills/`
are still not read. **`~/.gemini/config/skills/` re-verified (2026-12-26)**, eleventh round,
`agy 1.6.4`. Which copy is listed when a repository has a skill of the same name is under
"Antigravity: skills".

**Subagents.** **Verified (2026-09-23)**: the plugin bundle is not its only global
location. `~/.gemini/antigravity-cli/agents/<name>/agent.md`, a sibling of the global
skills directory and not written down in vendor documentation, is listed by `agy agent`,
this time without `--new-project` and without a workspace. The global `~/.agents/agents/`
is not read, the same asymmetry as at project level, where `.agents/agents/` is the one it
does read. The plugin-bundle `agents/` directory named under "Antigravity: subagents" is a
third path and was still not fixtured, because a bundle has a name this tool would have to
invent. **Re-verified (2026-10-12)**, `agy 1.3.3`, through `agy agent`, which needs no
credentials: globally both `~/.gemini/antigravity-cli/agents/` and
**`~/.gemini/config/agents/`**, which no earlier round had fixtured and which is where
agy's first-start migration moves the old directory's content (above). The old directory
is still read in this version, against a home holding `~/.gemini/config/.migrated` as
well, but its skills sibling already is not, so `~/.gemini/config/agents/` is the one to
rely on. `~/.agents/agents/` is still not read. **`~/.gemini/config/agents/` re-verified
(2026-12-26)**, eleventh round, `agy 1.6.4`.

**Directory location.** **No variable of its own was found that moves `~/.gemini`**
(**Verified (2026-10-16)**, ninth round, `agy 1.3.5`, `experiments/machine-dir-antigravity`).
The one candidate its binary names, `ANTIGRAVITY_APP_DATA_DIR`, does not: with it pointing
at a second copy of the directory, `agy agent` listed the probe subagent in
`~/.gemini/config/agents/` and not the one in the copy, as the control run without it did,
and agy wrote its own state under `~/.gemini/antigravity-cli/` and nothing into the copy.
Both homes carried the migration marker.

### OpenCode: machine-level paths

**Entry file.** A global `~/.config/opencode/AGENTS.md`, and since `opencode 2.x` nothing
else (**Verified (2026-10-12)**, eighth round, `opencode 2.0.25`, through the recorded
request described under "OpenCode: entry file"): `~/.claude/CLAUDE.md` without a
`~/.config/opencode/AGENTS.md` reached no request, where `~/.config/opencode/AGENTS.md` did.
**Up to `opencode 1.15.4` `~/.claude/CLAUDE.md` was a fallback**: with a marker in both
global files only `~/.config/opencode/AGENTS.md` reached the context, and with that file
moved aside only `~/.claude/CLAUDE.md` did (**Verified (2026-09-12)**), the same fallback as
in a repository rather than the two independent reads vendor documentation described ("also
loads ... and, separately, ..."). Either way OpenCode never sees both. **An `AGENTS.md` in
the home directory itself acts as a second global file** for every session below it, by the
upward walk rather than as a global location (**Verified (2026-12-27)**, "OpenCode: entry
file").

**Skills.** Global equivalents of its three project directories, under
`~/.config/opencode/`, `~/.claude/` and `~/.agents/` (vendor docs). Both
`~/.claude/skills/` and `~/.agents/skills/` were **Verified (2026-09-23)**, and that time
deterministically: `opencode debug skill`, which `opencode 1.x` had, printed every skill
with the file it came from, so the round needed no self-report at all. It listed the probe
skill for the `~/.claude/skills/` fixture and for the `~/.agents/skills/` one, and only
its own built-in skill for the Antigravity and Codex fixtures. Its own
`~/.config/opencode/skills/` was not fixtured then, since nothing writes there. The CLI's
built-in configuration skill calls `~/.claude/skills/` and `~/.agents/skills/` "external
skills (auto-loaded)", which matches what `opencode debug skill` showed. **Re-verified
(2026-10-12)**, `opencode 2.0.25`, through `opencode api skill.list` ("OpenCode: skills"):
`~/.agents/skills/`, `~/.claude/skills/` and, fixtured for the first time
(`experiments/machine-skill-opencode`), `~/.config/opencode/skills/` are read, and neither
`~/.codex/skills/` nor either Antigravity directory is. How it settles a skill present in
two of these directories is under "OpenCode: skills", which covers both levels, and so is
that each of them is searched recursively, dot directories included (**Verified
(2026-12-27)**).

**Commands.** Its global commands directory is **Verified (2026-09-25)**, fifth round, and
deterministically: `opencode debug config` lists a command placed at
`~/.config/opencode/commands/<name>.md` under the resolved configuration's `command` map,
and lists none against a scratch home without it (`experiments/machine-command-opencode`).
The singular `command/` is read as well. No documentation this repository could cite had
named either spelling, which is why the path went unwritten until it was run.
**Re-verified (2026-10-12)**, `opencode 2.0.25`, through `opencode api command.list`:
`~/.config/opencode/commands/` and the singular `~/.config/opencode/command/`
(`experiments/machine-command-opencode-singular`) are read, Claude Code's
`~/.claude/commands/` is not.

**Subagents.** `~/.config/opencode/agents/` (**Verified (2026-09-23)**), settled the same
deterministic way as the project path and with the same two commands: `opencode agent list`
showed `probe-msa-opencode (subagent)` beside the built-ins for that fixture and only the
built-ins for the other four machine-level subagent fixtures, and `opencode debug agent`
resolved the file into `{name, mode: subagent, description, prompt}`, the name out of the
file name and the body into the prompt, exactly as this tool writes it. **Re-verified
(2026-10-12)**, `opencode 2.0.25`, through `opencode api agent.list`:
`~/.config/opencode/agents/` is read, as `mode: subagent`, and no other machine-level
fixture is.

**Directory location.** **`XDG_CONFIG_HOME` and `OPENCODE_CONFIG_DIR` both replace
`~/.config/opencode`, and the second wins** (**Verified (2026-10-15)**, ninth round,
`opencode 2.0.28`, `experiments/machine-dir-opencode`). With `XDG_CONFIG_HOME` set, the
agent, command and `AGENTS.md` in `$XDG_CONFIG_HOME/opencode/` were read and those in
`~/.config/opencode/` were not; with `OPENCODE_CONFIG_DIR` set, the agent and `AGENTS.md` in
that directory itself were read, the copy there holding no command, and neither the agent,
the command nor the `AGENTS.md` in `~/.config/opencode/` was; with both set only
`OPENCODE_CONFIG_DIR`'s `AGENTS.md` was sent. The
agents and commands came from `opencode api agent.list` and `command.list` against a
scratch `opencode serve`, the `AGENTS.md` from the recorded request described under
"OpenCode: entry file", and `opencode debug paths` named the same directory as `config`
each time.

### Machine-level paths: convergence

**The machine level converges less than the project level for Skills, and differently.**
`~/.agents/skills/` buys Codex and OpenCode but not Antigravity, which reads its own
`~/.gemini/config/skills/` and nothing else; the project-level `.agents/skills/` buys all
three. So the one convergence Skills have shrinks by one provider when the same question is
asked a directory level up, which is precisely the kind of difference that cannot be
inferred from the project result and had to be run. Full matrix, one isolated fixture per
row, all four CLIs against each:

| Machine-level skill path | Claude Code | Codex | Antigravity | OpenCode |
|---|---|---|---|---|
| `~/.claude/skills/<name>/SKILL.md` | yes | no | no | yes |
| `~/.agents/skills/<name>/SKILL.md` | no | yes | no | yes |
| `~/.gemini/config/skills/<name>/SKILL.md` | no | no | yes | no |
| `~/.gemini/antigravity-cli/skills/<name>/SKILL.md` | no | no | no, moved on first start | no |
| `~/.codex/skills/<name>/SKILL.md` | no | yes | no | no |

Versions: `claude 2.1.284`, `codex-cli 0.160.0`, `agy 1.3.3`, `opencode 2.0.25`, the eighth
round. The fourth round's were `claude 2.1.259`, `codex-cli 0.156.1`, `agy 1.2.2` and
`opencode 1.15.4`, and only the Antigravity column has changed since: it listed a skill from
`~/.gemini/antigravity-cli/skills/` then, in a scratch home without the migration marker,
and there was no `~/.gemini/config/skills/` row. The rows name where a skill is written; a
`SKILL.md` deeper in the directory is found too by OpenCode in each of its directories and,
outside dot directories, by Codex in `~/.agents/skills/` ("OpenCode: skills", "Codex:
skills"). Whether `agy 1.2.2` already migrated on first start, which would make that result
the same artefact, was not established.

**Subagents have no convergence at the machine level either, and it is not the project level
with a prefix.** Each provider reads only global paths of its own, `~/.agents/agents/`
reaching nobody at all, where the project-level `.agents/agents/` at least reaches
Antigravity. Two rows have no project-level counterpart to derive them from, which is the
whole reason this had to be run: Codex reads a personal subagent file although it reads no
project one, and Antigravity's global directories sit beside its global skills directory
rather than in the plugin bundle its documentation names.

| Machine-level subagent path | Claude Code | Codex | Antigravity | OpenCode |
|---|---|---|---|---|
| `~/.claude/agents/<name>.md` | yes | no | no | no |
| `~/.gemini/config/agents/<name>/agent.md` | no | no | yes | no |
| `~/.gemini/antigravity-cli/agents/<name>/agent.md` | no | no | yes, moved on first start | no |
| `~/.config/opencode/agents/<name>.md` | no | no | no | yes |
| `~/.codex/agents/<name>.toml` | no | yes | no | no |
| `~/.agents/agents/<name>/agent.md` | no | no | no | no |

Versions: `claude 2.1.284`, `codex-cli 0.160.0`, `agy 1.3.3`, `opencode 2.0.25`, the eighth
round, which added the `~/.gemini/config/agents/` row; the fourth round's were
`claude 2.1.259`, `codex-cli 0.156.1`, `agy 1.2.2` and `opencode 1.15.4`. Note the file
shapes differ down the column as well as the directories: a flat `<name>.md` for Claude
Code and OpenCode, a directory holding `agent.md` for Antigravity, and TOML with a
`developer_instructions` field for Codex.

**Where each directory is converges on nothing either.** Two CLIs read theirs from one
variable of their own, OpenCode from either of two, Antigravity from none that was found,
and the shared `~/.agents` follows none of them: Codex goes on reading `~/.agents/skills` under `$HOME` with `CODEX_HOME` set
elsewhere. A variable listed here replaces the directory rather than adding a second one
beside it, which is what lets a tool writing into the directory follow the same variable.

| Directory | Read from instead when set | Evidence |
|---|---|---|
| `~/.claude` | `$CLAUDE_CONFIG_DIR` | Verified (2026-10-15) |
| `~/.codex` | `$CODEX_HOME` | Verified (2026-10-15) |
| `~/.gemini` | nothing found; `ANTIGRAVITY_APP_DATA_DIR` does not move it | Verified (2026-10-16) |
| `~/.config/opencode` | `$OPENCODE_CONFIG_DIR`, else `$XDG_CONFIG_HOME/opencode` | Verified (2026-10-15) |
| `~/.agents` | nothing found; `CODEX_HOME` leaves it under `$HOME` | Verified (2026-10-15), for Codex |

Versions: `claude 2.1.299`, `codex-cli 0.160.0`, `agy 1.3.5` and `opencode 2.0.28`, the
ninth round.

## Other mechanisms

Out of scope for `agent-instructions`, and noted for completeness: each CLI has at least
one more extension surface beyond the four capability kinds this tool models, listed here
so "complete" actually means complete, not because any of them are planned:

- **Hooks**: Claude Code (`settings.json`), Antigravity (`hooks.json` in a plugin bundle).
  Lifecycle interception, not instruction content.
- **MCP server configuration**: Claude Code (`.mcp.json`), Antigravity
  (`mcp_config.json`), Codex (an `mcp` subcommand, possibly not a repository-committed
  file at all), OpenCode (its own MCP config). Considered and deliberately left out, not
  merely unplanned: MCP configs routinely carry credentials in their `env` fields, and
  this tool's whole design commits everything it produces to git (§1.1 of
  `docs/REQUIREMENTS.md`); doing the same for MCP config would mean committing secrets,
  which conflicts directly with the standing rule that a secret reaching git counts as
  compromised. It is also structured configuration (a process to launch, not prose a
  model reads), a different authoring shape than every capability kind this tool
  currently models. Revisit only alongside a real answer to the secrets question (for
  example, compiling placeholder references only, never values, if every target provider
  even supports that), not as a straightforward fifth capability kind.
- **Plugins**: Antigravity's full bundle format (`skills/`, `agents/`, `rules/`, hooks,
  MCP, packaged together) and OpenCode's separate Plugins system (npm packages, deeper
  integrations than Commands or Skills). Neither has a Claude Code or Codex equivalent at
  this granularity.

## Empirical verification

How every claim above was established, round by round, and the lessons each round left.

### Running a round

**After an upgrade of any of the four CLIs, run the probe** in a clone of this repository:

```bash
npm run probe
```

It compiles two fixtures (`experiments/round/fixtures/`), a repository and a machine source,
with the compiler of that clone into a scratch directory, runs every installed CLI against
them, and reports per CLI and compiled file meant for it whether the CLI loaded it. A file that was not
loaded is a `FAILED` line naming the file and its path; a CLI that is not installed is
`skipped`; a CLI whose answer could not be read is `FAILED, no answer`, which says that the
probe or the CLI's output format needs a look and nothing about the paths. The exit code is
0 only when everything asked was loaded. One skill is in both targets with different content.
Each copy is asked about alone, and then, where the CLI's answer tells them apart, both
together over five runs, to report which one wins.

- **It asks no model and needs no login**, and copies no credentials. Claude Code answers
  through its `init` event and the `InstructionsLoaded` hook, Codex through `codex debug
  prompt-input`, OpenCode through a private server and through the request it sends to a
  local endpoint that records it, Antigravity through `agy agent` and through such a request.
- **It writes nothing outside its scratch directory**, which lies in the system's temporary
  directory and is removed at the end, also after an interrupt. Every CLI gets a home there
  and an environment of its own, so no live configuration takes part.
- **`--skip <cli>`** leaves a CLI out (`claude`, `codex`, `opencode`, `agy`), and
  **`--omit <path>`** deletes a compiled file before the CLIs run, which shows that the probe
  would notice. The path is written as the report writes it, `~/<path>` for a file of the
  machine target.
- **Antigravity on macOS**: agy in a scratch home may open the dialog "Keychain Not Found",
  where only Cancel is safe, "Reset To Defaults" resetting the login keychain. It
  was known before the eleventh round, though no round below recorded it or its version, and
  the eleventh did not see it. The probe warns before it starts agy, and `--skip agy` leaves
  it out.
- **agy needs no login because the local endpoint is set as its LLM gateway**, through
  `AGY_LLM_GATEWAY_URL`, `AGY_LLM_GATEWAY_API_KEY` and `AGY_LLM_GATEWAY_MODELS`. The
  variables come from the strings of its binary, not from vendor docs. Should a version drop
  them, agy sends nothing to the endpoint and the probe reports "no answer".

**A verification round recorded below from the tenth on comes from the probe**: a new
heading with the date, the CLI versions it printed, which CLIs were skipped, and what
changed, and a dated mark in each section whose claim it changed. A question the probe does
not ask (a limit, a new directory, another frontmatter field) still takes an isolated
fixture of its own, as in the rounds before.

### First round, 2026-09-01: the repository paths

Verified 2026-09-01 by building a throwaway probe repository with a distinct
`MAGIC-<name>` string in every relevant location (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`,
`.claude/rules|skills|commands|agents/`, `.agents/skills|agents/`,
`.opencode/skills|commands/`), then running each CLI's non-interactive mode
(`claude -p`, `codex exec`, `agy -p`/`agy --new-project -p`, `opencode run`, without
interactive approval) against it, asking each to report which strings it saw automatically at
session start versus only after actively opening a file.

### Second round, 2026-09-12: the machine-level rules files

A second round on 2026-09-12 covered the machine-level claims the first round had left on
vendor documentation alone, for AINST-9. Method as above, with the probe moved from a
repository to the global files themselves: a distinct `MAGIC-` marker was appended to the
real `~/.gemini/GEMINI.md`, `~/.claude/CLAUDE.md`, one file under `~/.claude/rules/` and
`~/.config/opencode/AGENTS.md`, each CLI was run in a directory carrying no instruction
file of its own, and each was asked which markers it had been given without opening
anything. Single-variable throughout, per the second lesson under "Lessons from the first
round": OpenCode's fallback was separated from a double read by moving one file aside and
running the identical probe again, and Claude Code's rules-directory auto-load was separated
from every other route into a session's context by marking one rules file rather than all of
them. Every file was restored from a copy afterwards and checked back by SHA-256.

### Third round, 2026-09-13: the subagent paths

A third round on 2026-09-13 settled the Subagent paths, for AINST-11, which the first round
had left on vendor documentation for two providers: Codex's `.codex/agents/` and OpenCode's
`.opencode/agents/`, neither of which had a fixture at that exact path. Four isolated probe
directories were built under `experiments/`, each holding exactly one subagent definition
and no instruction file of its own (`probe-subagent-agents`, `-codex`, `-opencode`,
`-claude`, one per candidate path, `.claude/agents/` included as the control that asks
whether the other three providers read Claude's path the way OpenCode reads its
`.claude/skills/`). Each of the four CLIs was then run against each of the four fixtures.

They are directories inside this repository rather than separate repositories, so every run
also saw this repository's own root `AGENTS.md` and the `CLAUDE.md` symlinked to it, because
all four providers walk upward for rules files ("Entry files" above). That is harmless for a
question about subagent paths, and it stays harmless only while the repository root carries
no `.claude/`, `.agents/` or `.opencode/` directory of its own, which is the one condition a
re-run has to check before trusting these results. Machine-level agent directories do reach
a run the same way, which is why the Claude Code result is stated as a contrast between
fixtures rather than as an absolute list.

**That third round rested on self-report far less than the two before it, which is what
made it stronger.** Three of the four CLIs expose a deterministic listing that answers the
question outright: `opencode agent list` (plus `opencode debug agent <name>` for the
resolved definition), `agy --new-project agent`, and, offline, `codex debug prompt-input`,
which renders the model-visible prompt as JSON. Two CLIs were nonetheless asked. Claude
Code has no equivalent listing at all (`claude agents` manages background sessions, not
definitions), so it was asked, and asked to read back a literal list it had been given
rather than to characterize its own context. Codex was asked as well, because
`prompt-input` covers the prompt and not the tool schemas, so it cannot by itself
distinguish "not discovered" from "discovered and delivered as a tool definition"; the
`codex exec` run closed that gap and agreed with the empty `prompt-input` result. Codex's
is therefore the weakest link in the round, and the one worth re-testing first when a new
version ships, which the fourth round below then did, finding that it had changed. The
first attempt at that run named the marker string in the question itself and so planted
what it was looking for, which the CLI correctly reported as coming from the question; it
was re-run without the marker, asking only for agent names and descriptions verbatim. Ask
for the evidence, never for the string you expect back.

### Fourth round, 2026-09-23: the machine-level skill, subagent and command paths

A fourth round on 2026-09-23 settled the machine-level Skill, Subagent and Command paths,
for AINST-19, which every round before it had left on vendor documentation: AINST-11 put
them out of scope deliberately, and AINST-12 built `compile --machine` against them anyway,
marking the gap in the code, in `README.md`, in `docs/ARCHITECTURE.md` and at requirement
level in FR-12. Method as in the third round, with the probe moved from a repository to a
**scratch home**: eleven fixtures under `experiments/machine-*`, each one a home-directory
subtree holding exactly one skill, subagent or command, copied into a throwaway `$HOME`
that carries nothing else. The exception is `machine-skill-both`, which holds one skill in
two directories on purpose and answers a question of its own ("OpenCode: skills"). The
three CLIs with a deterministic listing were run against every fixture; Claude Code, which
has none and costs a model call per run, was asked the question matching each fixture's
kind, plus the skills question against all four skill fixtures and the subagent question
against all five subagent ones, which is what the two matrices need. Every run had `HOME`
pointed at the fixture, from a working directory holding no instruction file of its own.
The machine's real `~/.claude` was never written to, which is the same rule
`copyMachineTarget` follows for the tests.

**Two of the four CLIs needed no self-report at all, and a third needed one only for
Skills.** `opencode debug skill` and `opencode agent list` both name the file a definition
came from, and Codex answers through its own warnings. Antigravity's `agy agent` lists
custom agents, but it has no equivalent listing for skills, so that half was asked; Claude
Code has neither and was asked throughout, in the third round's shape, to read back a list
it had been given rather than to characterize its own context.

**The Codex technique is the one worth carrying forward: a deliberately broken file is a
deterministic probe for whether a directory is read at all.** A malformed fixture makes the
CLI name the exact path it failed to parse, which works offline, needs no model call, and
cannot hallucinate. It is what settles a case self-report cannot: asked four times against
the same fixture, the CLI named the probe agent three times and listed only its built-ins
once, which is an answer nobody should build a mapping on. The malformed file gives the
same answer every time, and placed at the project path it stays silent, which is what makes
the split between the two paths a finding rather than a guess. A second, milder file
established the required fields one at a time: no `name` gives "must define a non-empty
`name`", no `description` gives "must define a description", no `developer_instructions`
gives "must define `developer_instructions`", and the complete file produces no warning at
all.

**The round closed with the question asked the other way round**, which a fixture cannot
answer: not "is this path read" but "is what the tool writes there read". `compile
--machine` was run into a scratch home through the library rather than the CLI, whose
guard refuses any target but the real `~/.claude` (ADR-003), and the three CLIs with a
deterministic listing were pointed at the result. `opencode debug skill` showed the
compiled `deploy` skill and `opencode agent list` the compiled `critic` subagent; `agy
agent` showed `critic` out of the newly added Antigravity directory, so that row works with
the rendering this tool actually produces and not only with a hand-written fixture; and
`codex debug prompt-input` showed `deploy` under `~/.agents/skills`. Worth repeating on any
round that changes a rendering, since a correct path and a readable file are two claims.

**Claude Code was the exception, and the obstacle was authentication rather than
introspection.** In the fourth round it reported `Not logged in` in every scratch home and
under every `CLAUDE_CONFIG_DIR` override, so its probes needed a signed-in session where a
scratch home was enough for the other three. The eighth round found a way without one. One
self-inflicted error is worth recording too, since it cost a whole pass: the first run
disallowed the `Task` tool along with the file tools, so the session had no delegation tool whose types it could report, and
every subagent answer came back `NONE` for that reason rather than because a fixture was
unread. Take away the tool and you take away the evidence.

### Fifth round, 2026-09-25: unknown frontmatter, Codex's TOML and two global paths

A fifth round on 2026-09-25 asked what a provider does with frontmatter it did not ask for,
for AINST-21, which had to decide whether a fragment may carry fields only one provider
reads, and for AINST-23, which had to decide whether this tool renders Codex's TOML. Both
decisions rest on the answers, so neither was allowed to rest on vendor documentation. The
fixtures are `experiments/frontmatter-skill-variants`, `machine-skill-foreign`,
`skill-both-distinct`, `machine-subagent-codex-rendering`, `machine-rules-codex`,
`machine-rules-agents` and `machine-command-opencode`; versions `claude 2.1.281`,
`codex-cli 0.156.1`, `agy 1.2.9`, `opencode 1.15.4`. Findings are under "Skills: frontmatter
beyond name and description", "OpenCode: skills", "Codex: machine-level paths" and
"OpenCode: machine-level paths".

**It corrected the round before it, and the way it did is the lesson.** The fourth round
wrote one skill to two directories and read back one listing, so it recorded which copy
OpenCode chose as though that were a rule. Here the two copies differed and the identical
run was repeated ten times, and the answer changed from run to run. A single observation of
a choice between two things is not evidence that the choice is fixed: **make the
alternatives distinguishable, and repeat the run before recording which one won.**

**It also closed two gaps the earlier rounds had left on documentation that did not
exist**, both with a deterministic answer. Codex's global rules file had been recorded as
"no convention confirmed" since the first round, and OpenCode's global commands directory
as "not written down anywhere", and in both cases the sentence described the reading done
rather than the CLI. One `prompt-input` and one `debug config` against a scratch home
settled both, which is the method's whole argument in miniature: a claim nobody could
confirm is a claim nobody ran.

**Antigravity was the one CLI asked rather than read**, and the round kept to the third
round's discipline for it: four single-key variants in one workspace first, then the one
that went missing alone, and then that same file with its one suspect line removed. The
difference between the last two runs is a single line of frontmatter, which is as close to
a deterministic answer as a self-report gets.

### Sixth round, 2026-09-25: how much of a rules file each provider reads

A sixth round on 2026-09-25 measured how much of a rules file each provider reads, for
AINST-43, after the first onboardings produced `AGENTS.md` files of 47 to 153 KB. It was
prompted by a claim from elsewhere that Antigravity keeps its rules in `.agents/rules/`
rather than `AGENTS.md`, which turned out half right: the directory exists and is read,
with `trigger: always_on`, and `AGENTS.md` is read as well. Method as before, a scratch
home or a scratch workspace per question, one variable each. Codex was read
deterministically through `codex debug prompt-input` with a marker every 4 KB, three runs
per question; Antigravity was asked, once per fixture, to list the code words it had been
given, with each answer checked against a control that lacked the fixture. Findings are
under "Codex: entry file", "Codex: limits", "Antigravity: rules directory" and
"Antigravity: limits"; the lesson is that a limit is a fact to run, not to look up: the
Codex limit is documented and was never in this file, and Antigravity's is documented only
inside the CLI's own built-in skill.

### Seventh round, 2026-10-03: Claude Code and `AGENTS.md`

A seventh round on 2026-10-03 re-tested Claude Code's `AGENTS.md` handling, for AINST-45,
after its documentation began describing `AGENTS.md` support (added in `2.1.277`, tested
against `2.1.283`). Four scratch repositories, each a fresh `git init` with one marker per
instruction file, and `claude -p` asked to list the markers in its context with the path
each came from, without tools. Findings are under "Claude Code: entry file". The lesson is
the first round's, turned around: the claim had been verified, by running the CLI, and was
still the one that went stale, because it was a property of a version rather than of the
tool. A **verified** mark without a version is a mark with an expiry date nobody wrote
down.

### Eighth round, 2026-10-12: every path against current versions

An eighth round on 2026-10-12 re-ran the paths this document names, all but those listed
under "Not re-run in the eighth round", for AINST-47, against `claude 2.1.284`,
`codex-cli 0.160.0`, `agy 1.3.3` and `opencode 2.0.25`; agy had updated itself from `1.3.2`
before the first probe, so `1.3.3` is the version recorded. It was due because most marks
above named `claude 2.1.259`, `codex-cli 0.156.1`, `agy 1.2.2` and `opencode 1.15.4`,
OpenCode 2 is a major version that had removed the listing the fourth round relied on,
AINST-42 had seen agy stop reading the global skills directory this tool writes to, and
AINST-38 and the onboarding tickets of AINST-46 were about to rely on all of it.

Every fixture was copied into a fresh directory outside any repository, so no instruction
file above it could reach a run through the upward walk the third round had to account
for. A repository-level fixture went into a `git init` working directory under an empty
scratch home, a machine-level one became the scratch home, and every CLI ran under `env -i`
with only `HOME`, `USER`, `LOGNAME`, `PATH`, `TERM=dumb` and the locale set, so neither the
live configuration nor the caller's environment reached it. Nothing was placed in the live
`~/.claude`, `~/.codex`, `~/.gemini`, `~/.config/opencode` or `~/.agents`, which running
sessions read: every instruction path in them that a probe file could have reached was
searched afterwards for anything changed since before the first probe, and for any file
holding a `MAGIC-` marker, and both searches came back empty. A control run in an empty
scratch home came first for each CLI. The new fixtures are `experiments/probe-rules-*`,
`probe-skill-agents`, `probe-skill-opencode`, `probe-command-claude`,
`probe-command-opencode`, `probe-subagent-opencode-singular`, `machine-rules-claude`,
`machine-rules-opencode`, `machine-rules-gemini*`, `machine-skill-gemini-config`,
`machine-skill-opencode`, `machine-subagent-gemini-config` and
`machine-command-opencode-singular`; earlier rounds' fixtures were reused where they asked
the same question. Codex's limit fixtures, files of 20 to 83 KB, were generated for the run
as the sixth round's were.

**Three of the four CLIs answered without a model and without credentials, Claude Code now
among them.** Its `init` event under `--output-format stream-json` lists skills, subagent
types and slash commands before the CLI looks for a login, an `InstructionsLoaded` hook
given through `--settings` names every `CLAUDE.md` and rules file it loads, and the debug
log names the `AGENTS.md` its built-in plugin loads as a fallback. The signed-in session
the fourth round needed for Claude Code is no longer needed for anything this document asks
of it. Codex answered through `codex debug prompt-input` and, for subagents, the
malformed-file warnings, as before, this time with the broken file placed in every
subagent directory this document names, at both levels: only `~/.codex/agents/` produced a
warning. OpenCode answered through `opencode api skill.list`, `agent.list` and
`command.list` against a scratch `opencode serve` (what such a probe needs is under
"OpenCode: skills"), and for rules, which no listing covers, through a fake provider:
`opencode run --standalone` with a provider whose base URL pointed at a local endpoint that
recorded every request body, set through `OPENCODE_CONFIG_CONTENT` so that no configuration
file joined the fixture, and `--standalone` so no background service took part.
**A recorded request is the strongest evidence this document has**, stronger than a
listing, because it is what the CLI sends rather than what it reports having.

**Antigravity needed credentials for skills and rules**, and was asked in the third round's
shape, after a control run whose answers were the CLI's own skills and, for rules, `NONE`.
`agy agent` covered subagents without them. A fake provider did not work here:
`GEMINI_API_KEY` with `GOOGLE_GEMINI_BASE_URL` still asked for a sign-in, the auth mode of
a fresh home being unset. Its probes therefore ran signed in, each in a scratch home. Its
answers name the source of every rule, `<RULE[path]>` for a file and
`<RULE[user_global]>` for a global entry file, which brings a rules answer close to a listing. A run took minutes, so several
ran at once, and each needs a run directory of its own: two pairs of repeat runs that
shared one per pair deleted each other's home mid-run, and all four were discarded and run
again.

**The lesson is that a scratch home is not neutral.** agy treats one as a fresh install and,
on its first start, moves `~/.gemini/antigravity-cli/skills/`, `agents/` and `rules/` into
`~/.gemini/config/`, which silently turned the first pass's question "is the old directory
read" into "is the new one read". A rule placed in `~/.gemini/antigravity-cli/rules/` came
back tagged with a path in `~/.gemini/config/rules/`, and that mismatch gave it away. The
file tree before and after one `agy agent` run, which needs no credentials, then showed the
move and the symlinks deterministically, and every machine-level agy probe was repeated in
a home carrying `~/.gemini/config/.migrated`, as every workstation does. A probe home has
to be in the state of the machines the claim is about, not merely empty, and an answer that
names a path other than the fixture's is the sign that it is not.

**It closed with compiled output, as the fourth round did.** `test/fixtures/sample-repo` was
compiled into a scratch repository, and a scratch `~/.claude` was onboarded with `init
--machine` and compiled with `compile --machine`, both with `HOME` pointed at a scratch
home, which is all the CLI's guard compares against. At the repository level every
compiled skill, command and subagent was listed by each provider that reads its path, and
the compiled rules reached Claude Code, Codex and OpenCode, checked by their content; the
fixture's rules carry no marker for Antigravity to quote, so its rule paths rest on the
fixtures above. At the machine level Claude Code, Codex and OpenCode found the compiled
rules and skills, Claude Code and OpenCode the compiled subagent as well, and Antigravity,
in a home carrying the migration marker, found the compiled rules and subagent but not the
compiled skill, which `compile --machine` then wrote to
`~/.gemini/antigravity-cli/skills/` (moved in AINST-53, see the re-run below). What
changed is in the sections above: Antigravity's global skills directory, its second global
subagents directory and its further global entry files ("Antigravity: machine-level
paths"), its reading of a workspace `AGENTS.md` without `--new-project` ("Antigravity:
entry file"), and OpenCode's `CLAUDE.md` fallback, which `opencode 2.x` dropped ("OpenCode:
entry file", "OpenCode: machine-level paths").

### Eighth round re-run, 2026-10-14: Antigravity's compiled skills and subagents

**Re-run on 2026-10-14 for AINST-53**, `agy 1.3.3`, once `compile --machine` wrote
Antigravity's skills and subagents to `~/.gemini/config/skills/` and
`~/.gemini/config/agents/`. A scratch `~/.claude` onboarded with `init --machine` and given
the sample repository's skill, command and subagent fragments was compiled into a scratch
home carrying an empty `~/.gemini/config/.migrated`, and nothing was written under
`~/.gemini/antigravity-cli/`. In that home `agy agent` listed the compiled `critic`, and a
signed-in session asked to list its skills named the compiled `deploy` beside the two agy
ships. agy does not accept a sign-in made with the retired Gemini CLI and asks for one of
its own.

### Ninth round, 2026-10-15 and 2026-10-16: where each directory is

A ninth round on 2026-10-15 and 2026-10-16 asked, for AINST-57, whether a CLI reads its
whole directory from somewhere else when a variable of its own is set, against
`claude 2.1.299`, `codex-cli 0.160.0`, `agy 1.3.5` and `opencode 2.0.28`. It was due because the tool was about to let
every directory it writes be moved, and following a CLI's own variable is right only where
that variable moves everything the tool writes there, rather than only the CLI's settings
or a second directory read beside the first.

Each fixture, `experiments/machine-dir-claude`, `machine-dir-codex`,
`machine-dir-antigravity` and `machine-dir-opencode`, holds the provider directory twice: at its default, with one set of
markers, and under another name in the same scratch home, with a second set. Each CLI ran
under `env -i` as in the eighth round, once without the variable as the control and once
with it pointing at the second copy, so a run that read both, or read the default anyway,
would have shown it. None of the four needed a model or credentials: Claude Code answered
through the `init` event and the `InstructionsLoaded` hook and stopped at its login check,
Codex through `codex debug prompt-input` and the malformed-agent warning of `codex exec`,
which stopped before contacting the model, and OpenCode through `agent.list` and
`command.list` against a scratch `opencode serve` and through the recorded request of the
eighth round, whose fake endpoint answered every request with an error. Antigravity, which
documents no such variable, was asked about the one candidate its binary names, through
`agy agent`, in two runs only, each in a scratch home of its own carrying the migration
marker and deleted afterwards. `opencode debug`
has no `--server` or `--standalone` and reached for the default background service and its
port, so it served only for `opencode debug paths`. Nothing in the live provider
directories changed during the round: a checksum of every instruction file in them, taken
before the first probe and after the last, differed only in files the CLIs write on their
own in normal use, and no file there held a probe marker.

What it found is under "Directory location" in each CLI's section and compared under
"Machine-level paths: convergence": every variable found replaces the directory, OpenCode
honours two and prefers its own, Codex's leaves the shared `~/.agents` where it
was, and Antigravity's candidate moves nothing.

### Tenth round, 2026-12-24: the first one the probe ran

A tenth round on 2026-12-24 was the first run of the probe ("Running a round"), for AINST-54,
against `claude 2.1.357`, `codex-cli 0.179.0` and `opencode 2.0.28`, on macOS. It was
repeated on 2026-12-25 with the same versions, once the probe also asked about each copy of
the shared skill alone. **Antigravity
was skipped**, and followed in the eleventh round.

**All three loaded every file they were asked about**, at both levels: the entry files and
Claude Code's rules directories, and the skill, command and subagent files, each copy of the
skill both targets have on its own. Two things were not asked. Codex has no subagent file in
a repository. And OpenCode reads `.claude/skills/` beside `.agents/skills/`, where a compile
writes every skill too, but lists one file per skill, so the probe asks it about the
`.agents/skills/` copy alone. As a check of the probe itself, other runs deleted compiled
files first, and each was reported as not loaded. With both `.agents/skills/` copies of the
shared skill gone, OpenCode listed the repository's copy in `.claude/skills/` instead.

New were the answers about which copy of that skill wins ("Codex: skills", "OpenCode:
skills"). Claude Code was not asked that, since its `init` event names a skill without its
file. And three ways of asking
had changed under the probe while it was being written: Claude Code loads nothing from a
session's scratchpad ("Claude Code: entry file"), where a round run by an agent would
naturally put its files; Codex's skill list lost its descriptions; and its malformed-agent
warning needs a configured provider, which no longer matters, since `prompt-input` now names
subagents ("Codex: machine-level paths").

**The lesson is that a scratch home alone does not contain a CLI.** With `HOME` and `TMPDIR`
both in the scratch directory, Claude Code still created a directory per project under
`/private/tmp/claude-<uid>/`, until `CLAUDE_CODE_TMPDIR` was set as well. A round compares
what exists outside before and after, rather than trusting the variables it set.

### Eleventh round, 2026-12-26: Antigravity through the probe

The Antigravity part of the probe, skipped in the tenth round, ran on 2026-12-26 for
AINST-66, against `agy 1.6.4` on macOS, with somebody at the screen. The other three CLIs
were skipped (`--skip claude --skip codex --skip opencode`). **The dialog "Keychain Not
Found" did not appear**, nor did a login page, in any of three runs of the probe, which start
agy both with the gateway set and, for `--version` and `agy agent`, without it. Why it stayed
away was not established, so the probe goes on warning of it.

**agy loaded all 14 compiled files meant for it**: in the repository `AGENTS.md`, both
files in `.agents/rules/`, the skills in `.agents/skills/`, a command's among them, and the
subagent in `.agents/agents/`; at machine level `~/.gemini/GEMINI.md` and the rules, skills,
command and subagent under `~/.gemini/config/`. As a check of the probe itself, another run
deleted seven of them first, and exactly those seven were reported as not loaded.

**The LLM gateway works without a login**, where the redirect tried in the eighth round
(`GOOGLE_GEMINI_BASE_URL`) still asked for a sign-in. agy sent its whole prompt to the local
endpoint, so its rules and skills are now read from what it sends, like OpenCode's, and no
longer asked of a model. No credentials were copied. New were the answers about a skill
both levels have ("Antigravity: skills") and about invoking one as a slash command
("Antigravity: commands"). No claim about a path changed.

### Twelfth round, 2026-12-27: hidden skills, and how far OpenCode looks

A twelfth round on 2026-12-27, for AINST-69, asked three questions the probe does not ask,
against `codex-cli 0.179.0` and `opencode 2.0.28` on macOS, each with an isolated fixture in
a scratch home without a login. Claude Code and Antigravity were not asked. It was due
because single runs against a workstation's own skills had contradicted this document. Every
answer was the same in three of three runs, except where a single run is named.

- **Which skills are kept from the model**: `experiments/frontmatter-skill-variants` as the
  `.agents/skills/` of a scratch home, `experiments/machine-skill-openai-policy` with and
  without `disable-model-invocation: true` added to it, and the compiled output of the
  probe's two fixtures for a command's stand-in skill. Codex answered through `codex debug
  prompt-input`, and through a recorded request of `codex exec` for a skill invoked as
  `$<name>` (one run per case); OpenCode through `skill.list` and the recorded
  request, since the two disagree here, and through `command.list` for the stand-in (whose
  two listings were read once each).
- **How far up OpenCode reads `AGENTS.md`**: `experiments/probe-rules-above-root`, a chain of
  five directories with a marker in each, run from the lowest, `sub`. `HOME` was once `top`,
  the second of them, and once a directory outside the chain, each with and without a
  `git init` in `repo`.
- **How deep the skills directories are searched**: `experiments/machine-skill-nested`,
  copied into each of OpenCode's six directories and into Codex's `~/.agents/skills/`.

What it found is in "OpenCode: entry file", "Codex: skills", "OpenCode: skills", "Skills:
frontmatter beyond name and description" and "OpenCode: machine-level paths".

**The lesson is that an installed set of skills is not a fixture.** On the workstation nearly
every skill with `disable-model-invocation: true` was missing from Codex's prompt, which
looked like Codex honouring the field. Those skills also carried an `agents/openai.yaml` that
forbids implicit invocation, and the few that were listed did not. Two properties that
always come together cannot be told apart by looking; one skill with each of them alone can.

### Not re-run in the eighth round

These still stand on an earlier round or on vendor documentation: the frontmatter table
under "Skills: frontmatter beyond name and description" (the eleventh saw its last row again
for Antigravity, and the twelfth re-ran its Codex and OpenCode columns); Antigravity's 24 KB
and 20,000-token limits, its `.agents/rules.json` exclusion and its `--agent` role; Claude
Code's loading of a subdirectory's `AGENTS.md` when a file there is read, which needs a
session that reads files; what Claude Code lists for a skill or command without a
`description`, which no round has run; the fusion of skills and slash commands in Codex
(Antigravity's was run in the eleventh); and the paths no fixture has ever covered
(`/etc/codex/skills`, `~/.codex/prompts/`, Antigravity's plugin bundles).

### Lessons from the first round

Two lessons the first round produced, worth keeping in mind for any future
re-verification:

- **Vendor documentation describes intended behavior, not always what a given installed
  version actually does.** Confirmed useful here (Claude's `AGENTS.md` non-support, true
  when it was checked and no longer true from `claude 2.1.277` on, see the seventh round)
  and confirmed necessary here (Antigravity
  needed a real workspace, not just the documented file names, to behave as documented).
  The third round produced the sharpest case: Codex's documented `.codex/agents/` TOML
  subagents, down to the three required fields and three named built-ins, describe nothing
  that exists in `codex-cli 0.151.0`. A path can be documented in detail and still not be
  read, so record the version a claim was checked against, not just the claim.
- **A CLI's self-report about its own context is not fully reliable under noise.** The
  first OpenCode probe, run against a repository with a dozen similarly-described skill
  files across three directories, produced a wrong answer about `.claude/skills/`. A
  second, isolated, single-variable probe (one file, nothing else) got it right. Prefer
  isolated probes over compound ones whenever a CLI is asked to introspect itself.
