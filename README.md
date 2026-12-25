# agent-instructions

[![Tests](https://github.com/pascalweiss/agent-instructions/actions/workflows/tests.yml/badge.svg?branch=main)](https://github.com/pascalweiss/agent-instructions/actions/workflows/tests.yml?query=branch%3Amain)
[![Latest version](https://img.shields.io/github/v/release/pascalweiss/agent-instructions)](https://github.com/pascalweiss/agent-instructions/releases/latest)
[![Licence](https://img.shields.io/github/license/pascalweiss/agent-instructions)](LICENSE)
[![Supported Node versions](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fpascalweiss%2Fagent-instructions%2Fmain%2Fpackage.json&query=%24.engines.node&label=node)](package.json)

Write the instructions for your AI coding agents once, and compile them into the files
Claude Code, Codex, Antigravity and OpenCode each read.

```mermaid
flowchart LR
  source["<b>.agent-instructions/</b><br/>rules, skills,<br/>commands, subagents"]
  compile(["agent-instructions<br/>compile"])
  source --> compile
  compile --> claude["<b>Claude Code</b><br/>CLAUDE.md<br/>.claude/"]
  compile --> codex["<b>Codex</b><br/>AGENTS.md<br/>.agents/skills/"]
  compile --> antigravity["<b>Antigravity</b><br/>AGENTS.md<br/>.agents/"]
  compile --> opencode["<b>OpenCode</b><br/>AGENTS.md<br/>.opencode/<br/>.agents/skills/<br/>.claude/skills/"]
```

Kept by hand, those copies drift apart, and an agent works without a convention you wrote
down months ago. With this tool you maintain one directory and commit what it compiles.
Whoever clones your repository needs nothing installed: the compiled files are ordinary
files.

## Example

You write three files:

```
.agent-instructions/
  rules/core.md        what every agent has to know (core: true)
  rules/commits.md     how commits are worded
  skills/release.md    how a release is made
```

```markdown
---
kind: rule
core: true
---

# Shop API

Run `npm test` before you hand work over.
```

`agent-instructions compile .` turns them into:

```
CLAUDE.md                            the core rule
.claude/rules/commits.md             the other rule
AGENTS.md                            both rules in one file
.agents/rules/core.md, commits.md    one file per rule
.claude/skills/release/SKILL.md      the skill
.agents/skills/release/SKILL.md      the skill
.agent-instructions/manifest.json    which files the tool owns
```

Edit a fragment, compile again, and only the files that change are rewritten. Files you
wrote yourself are never overwritten: the tool refuses instead.

## Install

You need [Node.js](https://nodejs.org) 22.18 or newer, and nothing else. The tool has no
runtime dependencies.

```bash
curl -fsSLO https://github.com/pascalweiss/agent-instructions/releases/latest/download/agent-instructions.tgz
npm install -g ./agent-instructions.tgz
agent-instructions --version
```

**It is not on the npm registry.** The package called `agent-instructions` there is a
different tool by someone else, so `npm install -g agent-instructions` and
`npx agent-instructions` do not get you this one.

To run it from source instead, clone the repository, then `npm install` and `npm link`.
`npm uninstall -g agent-instructions` removes either.

## Use it

**In a repository that already has a `CLAUDE.md`**, let the tool turn what is there into
fragments, once:

```bash
agent-instructions init .       # CLAUDE.md, .claude/rules/, skills, commands, agents
agent-instructions compile .
git add -A && git diff --cached  # review, then commit fragments and output together
```

**In a repository without one**, create a fragment such as `.agent-instructions/rules/core.md`
above, and compile.

**If there is an `AGENTS.md` or `GEMINI.md` already**, both ways refuse rather than overwrite
it. Move what is worth keeping into `CLAUDE.md` or a fragment and remove the file first
([why](docs/GUIDE.md#onboard-an-existing-repository)).

**To catch drift**, a fragment changed without a compile or a compiled file edited by hand:

```bash
agent-instructions compile --check .    # writes nothing, exits 1 with a diff
```

The [guide](docs/GUIDE.md) has the rest:
[running the check in GitHub Actions or GitLab CI](docs/GUIDE.md#in-a-pipeline),
[skills with scripts](docs/GUIDE.md#files-a-skill-needs-beside-skillmd),
[fields only one provider reads](docs/GUIDE.md#fields-only-one-provider-reads), and
[compiling your personal, machine-wide instructions](docs/GUIDE.md#compile-your-machine-level-instructions).

## What it does not do

- It does not synchronize repositories. Each one has its own fragments, and git moves them.
- It does not support Cursor, Copilot, or any CLI beyond the four above.
- It does not scope a rule to some paths: `init` refuses a rule with `paths:` frontmatter.
- It is tested on macOS and Linux, not on Windows.

## How it was built

This is a workshop report as much as a tool: I built it for my own repositories, with AI
agents doing much of the work from written tickets and decisions. The paper trail is part of
the repository.

- [`docs/PROVIDERS.md`](docs/PROVIDERS.md): what each CLI really loads, established by
  running it against the fixtures in [`experiments/`](experiments/) rather than taken from
  its documentation.
- [`docs/ADR/`](docs/ADR/): every design decision, with the rejected options.
- [`docs/REQUIREMENTS.md`](docs/REQUIREMENTS.md) and
  [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md): what it has to do, and how it is put
  together.
- [`changelog.md`](changelog.md): what changed, version by version.

`AINST-12`, `CDEF-12` and the like are keys of tickets on private boards, and Agentflow is my private
orchestrator that hands tickets to agents. Neither is needed to follow the text.

To work on it, see [`CONTRIBUTING.md`](CONTRIBUTING.md).

Merge requests of the Agentflow factory are opened by this project's own GitLab bot user.

## License

[MIT](LICENSE)
