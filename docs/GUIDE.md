# Guide

Everything the commands do, in detail. [`README.md`](../README.md) is the short version:
what the tool is for, how to install it, and a first compile. Why it works this way is in
[`ARCHITECTURE.md`](ARCHITECTURE.md) and the decision records in [`ADR/`](ADR/), and what
each CLI loads, with the evidence, is in [`PROVIDERS.md`](PROVIDERS.md). The copy inside an installed package
comes without those documents: they are at `github.com/pascalweiss/agent-instructions`.

## What a compile writes

One command runs the whole pipeline. The Fragment Loader (`src/fragments.ts`) reads and
validates a repository's `.agent-instructions/` authoring area. The Rule Compiler
(`src/rule-compiler.ts`) renders its `kind: rule` fragments into `CLAUDE.md`,
`.claude/rules/*.md` and `AGENTS.md`, per ADR-001. The Skill/Subagent/Command Compiler
(`src/capability-compiler.ts`) renders its `kind: skill`, `kind: command` and
`kind: subagent` fragments into each provider's own skills, commands and agents
directory, per ADR-005. The Output Writer
(`src/output-writer.ts`) puts that into a target working tree, writing only what actually
differs, removing what a previous run left behind, and refusing to overwrite a file
`.agent-instructions/manifest.json` does not list (ADR-007). `src/compile.ts` is the
first two stages together, kept apart from the CLI so that more than one command can have
them without its reporting. `--check` is one of those: it loads and renders exactly as a
compile does, then hands the write plan to the Check Engine (`src/check.ts`), which
reports the difference instead of applying it (ADR-004). `--machine` is the other: the
same rendering, compiled from a source of its own and sent to each CLI's own global
location instead of a repository's (`src/target.ts`, `src/machine-locations.ts`, ADR-003).
There the Package Reader (`src/package-reader.ts`) joins the pipeline, copying in the skills
of the packages the source declares (ADR-013). Onboarding (`src/init.ts`) sits outside the
pipeline: it runs once per target, before any of it can run at all.

A `kind: skill` fragment becomes `.agents/skills/<name>/SKILL.md`, which Codex,
Antigravity and OpenCode all read, plus `.claude/skills/<name>/SKILL.md`, because Claude
Code reads no `.agents/` path (`docs/PROVIDERS.md`, "Skills: convergence"). **Subagents
share no such location** ("Subagents: convergence"), so a `kind: subagent` fragment
becomes one file per provider that has them: `.claude/agents/<name>.md` for Claude Code,
`.agents/agents/<name>/agent.md` for Antigravity, `.opencode/agents/<name>.md` for
OpenCode, and nothing for Codex, which reads no subagent file inside a repository (it does
read a personal one, see the machine-level section below). Every one of these paths was
established by running the CLIs rather than taken from vendor documentation, and
`docs/PROVIDERS.md` carries the evidence.

A `kind: command` fragment becomes `.claude/commands/<name>.md` and
`.opencode/commands/<name>.md`. Codex and Antigravity have no command mechanism of their
own: a skill file auto-converts into their slash command (`docs/PROVIDERS.md`, "Codex:
commands", "Antigravity: commands"). So a command reaches them
through a skill: the skill fragment of the same name when there is one, and otherwise a
skill the compiler writes from the command itself, carrying `disable-model-invocation:
true` so that Antigravity keeps it invoked by name, as a command is (ADR-005, as amended).
Codex does not honour that field and offers the skill by relevance too (`docs/PROVIDERS.md`,
"Skills: frontmatter beyond name and description").
Such a command must carry a `description`, which is what that skill is found by. Where a
skill of the same name exists and its body (or description, where the command authored
one of its own) says something else, a compile warns: those two providers invoke the
skill's wording, not the command's. The files are written either way: a warning is
content that exists and is unreachable, never a refusal.

Each kind is validated for the two frontmatter fields whose meaning depends on it.
`core: true` is refused on all three invoked kinds, since no provider loads such a
fragment's body at session start, only its name and description (`docs/PROVIDERS.md`,
"Skills: convergence", "Subagents: convergence", "Commands: convergence"), so there is no
entry file for the flag to place the body in. A `description` is required of a
`kind: skill` and a `kind: subagent` fragment, since that is what every provider shows to
decide whether to invoke it; it is optional for a `kind: command`, which is invoked by its
name, and refused on a `kind: rule`, whose body is loaded as prose with nothing reading a
description.

### How much of the rules each provider reads

Claude Code loads every rule in full. Codex and Antigravity do not, and both stop
silently (`docs/PROVIDERS.md`, "Claude Code: limits", "Codex: limits", "Antigravity:
limits"), which is why a compile does two things beyond `AGENTS.md`:

- Every rule also becomes `.agents/rules/<name>.md` with `trigger: always_on`, one file
  per rule, because Antigravity reads only so much of any one rule file and `AGENTS.md`
  for a real project is far larger. Past its always-on budget it offers the remaining
  rules as file paths to open; a compile warns when a project's rules exceed 60 KB, this
  tool's estimate of that budget.
- Codex reads `AGENTS.md` only up to a size its own configuration sets. The setting lives
  on the machine, not in the repository, and the tool does not read it, so a compile prints
  a `note:` when the file is larger than the default. Where the setting is in place, there
  is nothing to do, and the output is correct either way. Only a file larger than the
  recommended value is a `warning:`. Put `project_doc_max_bytes = 262144` in
  `~/.codex/config.toml`, or pass `-c project_doc_max_bytes=262144` wherever Codex is
  started with arguments of its own.

#### Make Codex's default limit binding

A repository that Codex has to read completely even where nobody raised that setting can
turn the note into a failure. Put this into `.agent-instructions/settings.json`:

```json
{ "requireCodexDefaultLimit": true }
```

From then on `compile` and `compile --check` exit 1 when `AGENTS.md` would be larger than
32768 bytes. The message names the size and the limit, and nothing is written; `--check`
reports that instead of a diff. Leave the file out where Codex always runs with the raised
limit: the size is then no problem, and the setting would only fail the pipeline.

- The file takes this one key, `true` or `false`. Anything else in it is refused, so a
  misspelt setting cannot pass for an active one.
- Only the `AGENTS.md` the tool writes is measured. Codex adds every `AGENTS.md` between the
  repository's root and its working directory to the same limit (`docs/PROVIDERS.md`,
  "Codex: limits").
- It works in a machine source too, where it measures the `AGENTS.md` written for Codex.
- Versions before 0.4.0 ignore the file silently. Raise the version a pipeline pins
  together with adding it.

### Files a skill needs beside `SKILL.md`

A skill that refers to scripts, references or templates keeps them in a directory beside
its fragment, named like it (ADR-010):

```
.agent-instructions/skills/deploy.md        the skill itself
.agent-instructions/skills/deploy/          its resources
.agent-instructions/skills/deploy/scripts/release.sh
```

Every file below `deploy/` is copied unchanged into every copy of the skill, next to the
`SKILL.md` the compiler writes, so each provider gets the same files. An executable file
stays executable in every copy, since a script the skill runs by path fails without the
bit; like git, the tool keeps that one bit and nothing else of the mode. Any file type
works: text is diffed by `--check`, anything else is reported as a binary file that
changed, and a copy whose executable bit differs is reported with git's `old mode` and
`new mode` lines. Such a directory is never searched for fragments. Only a skill may have
one, a top-level `SKILL.md` inside it is refused because the compiler writes that file,
and a symlink in or as it is refused like everywhere else.

### Fields only one provider reads

A skill, command or subagent may carry frontmatter for one provider only, in a block named
after it (ADR-009):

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
```

The blocks are `claude:`, `codex:`, `antigravity:` and `opencode:`. A block's lines are
copied verbatim, minus their indentation, into every file that provider reads for the
fragment, and a file several providers read carries all of their blocks. For a skill that
means `.agents/skills/` gets Codex's, Antigravity's and OpenCode's blocks and
`.claude/skills/` gets Claude Code's and OpenCode's, because OpenCode reads both and lists
one of the two copies (`docs/PROVIDERS.md`, "OpenCode: skills").

The tool reads a block's top-level keys and never its values, so it checks where a block
may go and not what it says:

- A rule carries no block. It reaches every provider the same way, and three of them read
  it from `AGENTS.md`, which has no frontmatter.
- A block may not set a field the tool writes: `name`, which is always the file's base
  name, `description`, and OpenCode's `mode`.
- A command takes no `codex:` or `antigravity:` block, since those two read the skill of
  the same name as their command. Put the block there.
- Two providers that read one skill file may not write the same key differently; written
  identically, it lands once.
- A block for a provider that gets no file of that kind under the target being compiled,
  a `codex:` block on a subagent compiled into a repository for instance, is a warning.

Two things are worth knowing because the tool cannot catch them. A block on a skill is
read by every provider of that file, and some of them honour fields they never documented:
Antigravity and OpenCode hide a skill carrying `disable-model-invocation: true` from the
model as Claude Code does, and Codex does not (`docs/PROVIDERS.md`, "Skills: frontmatter
beyond name and description"), so that field belongs in `claude:` rather than in a block that
lands in `.agents/skills/`. And a misspelt field reaches the provider as written, which most
of them ignore.

## Compile a repository

```bash
agent-instructions compile ~/dev/some-repository
```

It reads that repository's `.agent-instructions/` authoring area and writes every
provider's own structure into the same working tree, ready to review with `git diff` and
commit: `AGENTS.md`, `CLAUDE.md` and `.claude/rules/*.md` for the rules, and each
provider's skills, commands and agents directory for the rest (listed above). The path is required
and never defaults to the current directory: this command writes files, and a run from
the wrong shell directory would compile a repository nobody named.

Every refusal comes before anything is written. A fragment that does not load is
refused, and so is a `settings.json` that cannot be used or an `AGENTS.md` larger than it
allows ("Make Codex's default limit binding", above). A directory on the way to one of those
paths that is a symlink is refused, because the write would land in the tree the link
points at while the manifest recorded the path as if it had not, and a later run would
prune a file there. And a file the manifest does not list is never overwritten, which is
what a hand-written skill of the same name meets.

Only what actually changed is written, so running it after every edit leaves `git status`
quiet when nothing came of it. A repository with no authoring area is refused rather than
onboarded on the spot; `init` below is what creates one.

The command needs nothing installed inside the repository it compiles, and a repository
that only reads its committed output needs nothing at all (NFR-2).

## Check for drift before committing

```bash
agent-instructions compile --check ~/dev/some-repository
```

Answers "would a compile change anything?" and changes nothing while doing it. It exits
0 when the committed output already matches the authoring area, and non-zero when it does
not, naming every file that would change and printing a unified diff of each file it
would write, in the form `git diff` prints (whatever a compile refuses fails the check too,
with the compile's message in place of this report):

```
  would write   AGENTS.md
  would prune   .claude/rules/git.md

--- AGENTS.md (committed)
+++ AGENTS.md (compiled)
@@ -16,7 +16,7 @@
 ...
```

A file whose executable bit would change gets git's `old mode` and `new mode` lines above
its header, and no hunk when its content is the same; a new executable file gets
`new file mode 100755`.

It catches the two things nothing else does: an authoring area that was edited and
committed without being recompiled, and a generated file somebody edited by hand rather
than editing the fragment behind it. The manifest carries no content hashes, so this is
the safety net ADR-007 relies on for the second one.

It writes nothing, not to the target and not to a temporary location either. There is
nothing to clean up after it and nothing that can go half way, because it stops before
the write rather than undoing one (ADR-004).

### In a pipeline

A managed repository is meant to run the check in its pipeline, so that a generated file
edited by hand, or a fragment changed without a compile, fails the merge or pull request
that carries it (ADR-012). The tool writes no pipeline file itself: copy one of these, and
it is the repository's own from then on (ADR-004). Both download the released package at a
pinned version and need no secret.

GitHub Actions, as `.github/workflows/agent-instructions.yml`:

```yaml
name: agent-instructions
on: [push, pull_request]
permissions:
  contents: read
jobs:
  check:
    runs-on: ubuntu-latest
    env:
      AGENT_INSTRUCTIONS_VERSION: v0.4.0
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: |
          curl -fsSL -o "$RUNNER_TEMP/agent-instructions.tgz" "https://github.com/pascalweiss/agent-instructions/releases/download/$AGENT_INSTRUCTIONS_VERSION/agent-instructions.tgz"
          npm install -g "$RUNNER_TEMP/agent-instructions.tgz"
          agent-instructions compile --check .
```

GitLab CI, as a job in `.gitlab-ci.yml`:

```yaml
agent-instructions-check:
  image: node:22
  variables:
    AGENT_INSTRUCTIONS_VERSION: v0.4.0
  script:
    - curl -fsSL -o /tmp/agent-instructions.tgz "https://github.com/pascalweiss/agent-instructions/releases/download/$AGENT_INSTRUCTIONS_VERSION/agent-instructions.tgz"
    - npm install -g /tmp/agent-instructions.tgz
    - agent-instructions compile --check "$CI_PROJECT_DIR"
```

The job exits 0 when the committed output matches the fragments and fails with the diff
above when it does not. It checks a repository target only. A machine target writes into
the provider directories of a workstation, `~/.claude`, `~/.codex`, `~/.gemini`,
`~/.config/opencode` and `~/.agents`, which a pipeline's checkout does not have, so it
cannot be checked this way.

**Move the pin and the compiled output together.** The version pins how a compile renders,
and the committed output agrees with it only while both come from the same version. After
upgrading the tool, recompile the repository and raise `AGENT_INSTRUCTIONS_VERSION` in the
same commit; `agent-instructions --version` prints the version to pin. A repository compiled
with a newer version than its pin fails the job until then.

## Onboard an existing repository

```bash
agent-instructions init ~/dev/some-repository
agent-instructions compile ~/dev/some-repository
git -C ~/dev/some-repository add -A
git -C ~/dev/some-repository diff --cached
```

`init` runs once per repository and turns what is already there into fragments:
`CLAUDE.md`'s content becomes `.agent-instructions/rules/core.md` with `core: true`, and
each `.claude/rules/<name>.md` becomes `.agent-instructions/rules/<name>.md` with
`core: false`, keeping the placement the repository already had (ADR-008). It deletes and
modifies nothing, so after it finishes the repository still reads exactly as it did; the
`compile` that follows is what regenerates those files from the fragments, and its diff is
what gets reviewed before anything is committed.

It also adds one fragment that nothing was migrated into: the default rule,
`.agent-instructions/rules/agent-instructions.md`, `core: true`, which tells every agent
that these files are compiled and where to change them (ADR-012). Being core, it heads
`CLAUDE.md` and `AGENTS.md` after the first compile, which is where a person or an agent
about to edit one of them looks first, and that paragraph is the one change that compile
makes to `CLAUDE.md`. It is an ordinary fragment from then on, so reword or remove it as you
would any other. Where the repository already has a `.claude/rules/agent-instructions.md`,
that file is migrated as written instead and `init` says so; `init --machine` adds no
default rule, since its text describes a repository.

A repository onboarded before the default rule existed adds it by hand, as
`.agent-instructions/rules/agent-instructions.md`, then compiles; one onboarded with an
earlier wording replaces that file's text the same way:

```markdown
---
kind: rule
core: true
---

The instructions for AI agents in this repository are written in `.agent-instructions/`
and compiled by `agent-instructions` into the files each provider reads (`CLAUDE.md`,
`AGENTS.md`, `.claude/`, `.agents/` and every other path listed in
`.agent-instructions/manifest.json`). A generated file is never edited directly, because
every provider must receive the same input: change the fragment and run
`agent-instructions compile .`. The fragment and its output belong in the same commit,
and `agent-instructions compile --check .` fails until they agree. An agent that cannot
run `agent-instructions` does not change instructions at all, and says in its ticket or
merge request that an instruction change is needed.
```

`init` also writes `.agent-instructions/manifest.json` claiming every path it migrated
from. Without that the first `compile` would refuse each of those files as content it does
not own (ADR-007). A file added by hand *after* onboarding is still unlisted and still
refused, which is the case that guard exists for.

It refuses, rather than guessing, when the repository holds an entry file that is not the
root `CLAUDE.md`: `AGENTS.md`, `GEMINI.md`, or `.claude/CLAUDE.md`. Whether such a file
duplicates, extends, or has drifted from `CLAUDE.md` is a judgement no tool can make, and
the message names each one. Fold what is worth keeping into `CLAUDE.md` or a
`.claude/rules/` file, remove the file, and run `init` again. It refuses on the same
grounds for a rules file scoped with `paths:` frontmatter, which a fragment has no way to
express, for a symlinked source file or a symlink anywhere on the way to
`.claude/rules`, whose real content lives somewhere the message could not name, and for a
source that is not valid UTF-8, which would otherwise be migrated with every byte the
decoder could not read replaced.

Skills, commands and subagents come along too, so a project is complete after
onboarding (ADR-008, as amended). Each `.claude/skills/<name>/`, `.claude/commands/<name>.md`
and `.claude/agents/<name>.md` becomes a fragment of that name: its `description` becomes
the fragment's field, every other frontmatter key (`allowed-tools`, `model`, ...) goes
into a `claude:` block unchanged, and a skill's other files go into its resource
directory, an executable one staying executable. A file with no description gets the first
paragraph of its text that is not a heading as one, close to what Claude Code shows for it
(`docs/PROVIDERS.md`, "Claude Code: skills"; ADR-008 says where the two differ and why),
and `init` lists each such case so you can check it. The first compile then writes Claude
Code's copies back with the same values and gives every other provider its own. Two things
stay put: a skill, command or agent that is a symlink, which was installed from another
repository and is maintained there, and a file somebody placed by hand in another
provider's directory. Both are named in the report. A declared `name` that disagrees with
its directory or file name is refused, since the file name is the fragment's name.

A Claude Code `@path` import is the one such case it migrates rather than refuses, since
Claude Code goes on expanding it and nothing is lost. It does name every one it found:
in `AGENTS.md` the line is literal text, so what it points at reaches Codex, Antigravity
and OpenCode not at all (`docs/PROVIDERS.md`, "Claude Code: entry file").

## Compile your machine-level instructions

The machine-level instructions live in a repository of their own, the machine source,
with an authoring area at its root like any repository's. A compile writes nothing into
it: every file goes into the directory its CLI reads it from, Claude Code's included
(ADR-003).

```bash
export AGENT_INSTRUCTIONS_MACHINE_ROOT="$HOME/my-agent-instructions"
agent-instructions init    --machine "$AGENT_INSTRUCTIONS_MACHINE_ROOT"
agent-instructions compile --machine "$AGENT_INSTRUCTIONS_MACHINE_ROOT"
```

**`AGENT_INSTRUCTIONS_MACHINE_ROOT` has no default, and a live compile needs it set.** It
names the main checkout of the machine source, the one root that may write the
directories the CLIs read on this machine (FR-27). Set it in your shell's profile
(`~/.zshrc`, `~/.bashrc`, or whatever your machine's setup reads), as an absolute path, and
open a new shell. Until it is set, `init --machine` and every `compile --machine` that
would write those directories is refused, and the refusal prints the line to add.

The path is still required and is not assumed to be that variable's, for the same reason
every other command takes one: a command that writes files should work on the target it
was given rather than one it guessed.

`core` fragments become `~/.claude/CLAUDE.md`, the rest become `~/.claude/rules/<name>.md`,
and every rule is rendered inline into OpenCode's own `~/.config/opencode/AGENTS.md`,
Antigravity's own `~/.gemini/GEMINI.md` and Codex's own `~/.codex/AGENTS.md`, each written
independently from the same rendering. Every rule also goes to
`~/.gemini/config/rules/<name>.md` as an always-on file, Antigravity's global rules
directory, for the same reason it goes to `.agents/rules/` in a repository (ADR-011).
Raise Codex's limit here too: `project_doc_max_bytes = 262144` in `~/.codex/config.toml`.

Skills and subagents go to each provider's own global directory the same way:
`~/.claude/skills/` and `~/.claude/agents/`, `~/.agents/skills/` for Codex and OpenCode,
`~/.gemini/config/skills/` for Antigravity and `~/.gemini/config/agents/` for its
subagents, `~/.config/opencode/agents/` for OpenCode's, and `~/.codex/agents/<name>.toml`
for Codex's. Commands go to `~/.claude/commands/` and `~/.config/opencode/commands/`, the
same two providers as in a repository. **Every one of these was established by running the
CLI against a fixture at that exact path** (`docs/PROVIDERS.md`, "Machine-level paths");
the mapping was first built on vendor documentation, and two of its rows are paths that
documentation did not name. Codex's personal subagent file is written as
`~/.codex/agents/<name>.toml`: Codex's subagent definition is TOML, the one artifact this
tool writes that is not Markdown, carrying the fragment's name, description and body as
`name`, `description` and `developer_instructions`. A `codex:` block on a subagent is
therefore TOML as well, and worth writing carefully: Codex drops a subagent whose file
carries a key it does not define, and says so only in a warning when it starts ("Codex:
machine-level paths").

### Packages

A skill maintained in another repository reaches every provider through the machine
source, which declares that repository's directory of skills as a package (ADR-013). The
declaration is `.agent-instructions/packages.json`, beside the fragments, and names each
package by a path under the home directory, so it holds on every machine:

```json
{
  "packages": [
    { "path": "~/dev/my-tools/agent-skills" },
    { "path": "~/dev/mattpocock-skills/skills/engineering" }
  ]
}
```

A package is a directory of skills: each subdirectory is one skill, named by its
directory, holding a `SKILL.md` and whatever else the skill needs. A file beside the skills,
such as a `README.md`, and every entry beside them whose name starts with a dot are left
alone; inside a skill every file counts, dot files included. The declared directory may be
reached through a symlink, but nothing below it may be one. `compile --machine` copies
every file of every skill byte for byte, `SKILL.md` and its frontmatter included, keeping
the executable bit, into the three skill directories an own skill goes to:
`~/.claude/skills/`, `~/.agents/skills/` and `~/.gemini/config/skills/`. A package names no
provider, so its frontmatter reaches every provider of every copy as written. The copies
are ordinary output: the manifest lists them, `compile --check --machine` compares them,
and a skill removed from its package, or a package removed from the declaration, is pruned
by the next compile. A change in a package reaches the providers
with that compile too, not before.

**The tool never fetches, pulls or writes a package.** It reads each checkout as it finds
it on this machine, so every declared package has to be cloned before the compile, and
keeping it current is done with git beforehand. Read a package's changes before you
update it: a skill is instructions an agent acts on, and the next compile makes it active.

The compile is refused, writing nothing, when it cannot take a package as declared. The
message names the declaration, the package and the skill, and every problem the packages
have at once; a fragment that fails to load is reported first, on its own:

- the declaration is not that shape: not JSON, not that object, a key other than
  `packages` or `path`, a path that is absolute, does not start with `~/` or climbs out of
  the home, or a path declared twice;
- a package is, holds or lies inside the machine source, the main checkout
  `AGENT_INSTRUCTIONS_MACHINE_ROOT` names, or a directory the compile writes, where this run
  writes it or where a CLI reads it, so a scratch run refuses what the live one would;
- a package is missing (it is refused rather than skipped, since skipping it would prune
  its skills here), is not a directory, holds no skill, or has a `SKILL.md` at its top
  level, which is a single skill declared in place of its parent;
- a skill has no `SKILL.md`, or one that is not UTF-8 or opens with no closed frontmatter
  block; its frontmatter has no `name` equal to its directory's, or no `description` (a
  block scalar such as `description: >-` with indented lines counts, an empty one does
  not); its name or the path of one of its files holds a backslash; or a symlink lies
  inside it. A symlink beside the skills is refused too, and so is a file that cannot be
  read;
- a package skill's name, folded for case and Unicode normalization, is that of a skill or
  command of the source, or of another package skill. A command counts, since Codex and
  Antigravity receive it as a skill of its name.

A repository holds no packages: a `packages.json` in its authoring area is refused, since
its committed output has to compile the same where no home directory holds them.

**On a machine where skills of a package are already linked into those directories, the
links go first.** The first compile that declares their packages refuses a symlinked skill directory on its way
rather than writing through it into the package, and so does `compile --check --machine`.
Try the declaration in a scratch home before its merge, remove the links, then compile.
Links in `~/.config/opencode/skills/` lie in no directory a compile writes, so nothing
refuses them, and OpenCode reads them beside the copies: remove them with the others.

### Where the directories are

Every path above is a default. Each directory a machine-level run writes is found through
a variable of this tool's own, then through the CLI's own variable where the CLI has one
that moves the whole directory, so one setting moves it for both, and then at its default
(FR-26):

| Directory | This tool's variable | Then the CLI's own | Default |
|---|---|---|---|
| Claude Code's | `AGENT_INSTRUCTIONS_CLAUDE_DIR` | `CLAUDE_CONFIG_DIR` | `~/.claude` |
| Codex's | `AGENT_INSTRUCTIONS_CODEX_DIR` | `CODEX_HOME` | `~/.codex` |
| Antigravity's | `AGENT_INSTRUCTIONS_ANTIGRAVITY_DIR` | none | `~/.gemini` |
| OpenCode's | `AGENT_INSTRUCTIONS_OPENCODE_DIR` | `OPENCODE_CONFIG_DIR`, then `XDG_CONFIG_HOME` (as `$XDG_CONFIG_HOME/opencode`) | `~/.config/opencode` |
| The shared skills directory | `AGENT_INSTRUCTIONS_AGENTS_DIR` | none | `~/.agents` |
| The machine manifest's | `AGENT_INSTRUCTIONS_STATE_DIR` | `XDG_STATE_HOME` (as `$XDG_STATE_HOME/agent-instructions`) | `~/.local/state/agent-instructions` |
| The machine source | `AGENT_INSTRUCTIONS_MACHINE_ROOT` | none | none |

Which CLI variable moves which directory is in `docs/PROVIDERS.md`, "Machine-level paths:
convergence". An empty variable counts as unset, and one holding a relative path is
refused. The manifest names each file by its directory, `.codex/AGENTS.md`, and records
where each directory was, so a variable changed between two compiles stops the next one
with a message naming it, rather than letting it take a file of the same name in the new
place for its own: set it back, or move the files along and change the location the
manifest records.

### Try a change before it reaches the machine

Only the main checkout writes the directories the CLIs read, so a worktree of the source
has two ways to show what its change does, and neither touches the machine:

```bash
# What the merge would change here, read against the live directories; writes nothing.
agent-instructions compile --check --machine ~/worktrees/my-agent-instructions/TICKET-1

# Compile it into a scratch home instead, with every directory pointed there.
scratch=$(mktemp -d)
AGENT_INSTRUCTIONS_CLAUDE_DIR="$scratch/.claude" \
AGENT_INSTRUCTIONS_CODEX_DIR="$scratch/.codex" \
AGENT_INSTRUCTIONS_ANTIGRAVITY_DIR="$scratch/.gemini" \
AGENT_INSTRUCTIONS_OPENCODE_DIR="$scratch/.config/opencode" \
AGENT_INSTRUCTIONS_AGENTS_DIR="$scratch/.agents" \
AGENT_INSTRUCTIONS_STATE_DIR="$scratch/.local/state/agent-instructions" \
  agent-instructions compile --machine ~/worktrees/my-agent-instructions/TICKET-1
```

A compile from any root but the configured one is refused while any directory it would
write is, holds or lies inside one the CLIs read on this machine, whichever provider's,
so leaving one variable out, or pointing one at another provider's live directory, is
refused too. A CLI is pointed at the scratch output through its own variable, as in
`CLAUDE_CONFIG_DIR="$scratch/.claude" claude` or `CODEX_HOME="$scratch/.codex" codex`.
Packages are found under `HOME`, which the example leaves as it is, so the scratch compile
copies this machine's own checkouts of them; with `HOME` pointed at a scratch home as well,
it reads the packages of that home.

No provider directory is a git repository. A change is undone by reverting it in the
source and compiling again from the main checkout, which restores all four providers and
prunes what the change had added.

### Onboard the machine

`init --machine <source>` is the same one-time migration as for a repository, reading
Claude Code's directory, wherever the table puts it: its `CLAUDE.md`, `rules/*.md`,
`skills/`, `commands/` and `agents/` become fragments in the source, and the manifest
claims every file it read, so the first compile replaces each in place. It also claims the
three rules files of the other providers when they already exist and hold nothing, without
which the first compile would refuse them. When one of them holds real content it refuses
and names it, the same way it refuses a second entry file in a repository: what
`~/.gemini/GEMINI.md` says that `CLAUDE.md` does not is a judgement no tool can make. Fold
what is worth keeping into a fragment, remove the file, and run it again. It refuses the
same way while one of the further global entry files Antigravity reads holds content,
`~/.gemini/AGENTS.md`, `~/.gemini/config/GEMINI.md` and `~/.gemini/config/AGENTS.md`
(`docs/PROVIDERS.md`, "Antigravity: machine-level paths"): no compile writes them, so
whatever one says would reach Antigravity beside the compiled rules with nothing showing
it. An empty one is left where it is (ADR-003).

The skills, commands and agents that are symlinks into another repository stay where they are and are reported as external. A skill of that kind
reaches every provider once its repository is declared as a package and the link is
removed (see "Packages" above), not through `init`.

Getting the shape wrong is refused rather than obeyed. A source that is a provider
directory, lies inside one or holds one is refused, `~/.claude` above all, which is where
the source lived up to version 0.2.0. A machine onboarded that way moves without `init`, which
would take its compiled global files for content: copy `~/.claude/.agent-instructions/`
without its `manifest.json` into the new source, move aside every file that manifest
lists, which the next compile writes again, delete it, and compile from the new source.
Nothing reads the old manifest. A machine that has a manifest already is
refused too, since onboarding again would forget every file it lists. Without
`--machine`, a provider directory or the configured source is refused as a repository.

### Another machine, and every pull

The source is shared by pulling it, and a pull changes no provider directory: compile
again after each one, from the main checkout on that machine. The manifest is per machine,
in the state directory, so that compile prunes what was removed upstream. On a machine the
source is new to, clone it, set `AGENT_INSTRUCTIONS_MACHINE_ROOT`, and compile; the first
compile refuses the hand-written files still in that machine's provider directories, since
no manifest of that machine lists them, and moving each aside is the whole recovery.
