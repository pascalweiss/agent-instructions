# agent-instructions

A local CLI that compiles one repository's own authoring area for AI agent instructions
into the native instruction files four AI coding CLIs read. `README.md` covers installing
and running it, `docs/GUIDE.md` every command in detail.

**This repository is not itself managed by `agent-instructions`.** This file, the
`CLAUDE.md` symlink beside it and the rules in `.claude/rules/` are hand-written and stay
that way; there is no `.agent-instructions/` authoring area here to compile from, and
creating one is not a task waiting to be done. Edit them directly.

**The public repository on GitHub is a snapshot of a private one** (ADR-014). `.claude/`,
`.agentflow.yaml`, `docs/EPICS/` and `internal/` exist only in the private one, so a reference
to them below leads nowhere in a public clone; `CONTRIBUTING.md` says how a change gets in from
there. Everything else is written for the public: no private host, repository or address.

`jira.md`, `git.md`, `documentation.md`, `po-testing.md`, `changelog.md` and `testing.md` in
`.claude/rules/` are this repository's side of the contract the shared ticket skills read, so
they keep their file names and the sections those skills parse; `git-worktrees.md` beside
them holds the worktree convention. Claude Code loads them on its own; any other CLI opens
them by path.

## Read `docs/` before you start, every time

This repository is designed top down, and `docs/` is where the design lives. A ticket
description is a slice of it, never a replacement for it. Before writing any code for a
ticket, read the documents it names and those `.claude/rules/documentation.md` maps to its
scope. That rule says which document covers what and when to read it, which documents
describe the tool as built and which define the target, and how a document is changed.

## Do not rewrite the documentation on your own initiative

The documents under `docs/` are the source of truth, and they are reviewed deliberately.
If your ticket appears to contradict one of them, or a decision you need is missing, **say
so and ask**. Do not edit an ADR, a requirement, or the architecture document to make it
agree with the code you were about to write. A contradiction surfaced is useful; a
contradiction quietly edited away destroys the record of why the decision existed.

Adding a genuinely new decision is its own change (a new ADR), agreed first, not folded
into a feature ticket.

## Conventions

- **English throughout the repository.** Comments, documents, commit messages, branch
  names and test names included.
- **No em-dashes or en-dashes** in prose anywhere in this repository. Use a comma,
  parentheses, a colon, or rewrite the sentence.
- **Comments explain why, not what.** The existing files are the reference for the
  density and the tone.
- **Tests sit next to the code they cover** (`src/fragments.ts`, `src/fragments.test.ts`)
  and run on the TypeScript sources directly. Committed test input lives in
  `test/fixtures/`; anything a test writes goes to the gitignored `.tmp/`, resolved
  through `src/test-support/` and never derived from a test's own location.
- **`npm run check` is the gate** before handing work over: it builds, typechecks, then
  runs the tests. A bare `npm test` skips the tests that exercise the built artifact.
- **No runtime dependencies.** The tool ships with none, and adding the first one is a
  decision to raise, not a step to take while implementing something else.
- **`src/` may not use syntax Node's type stripping cannot erase** (enums, namespaces,
  parameter properties). `erasableSyntaxOnly` catches it at compile time. Relative
  imports carry a `.ts` extension on purpose.
