# Compile once for every CLI

**Persona:** Pascal, working inside one of his own repositories, switching between AI
coding CLIs depending on the task and on provider availability.

---

Pascal has a repository with a `CLAUDE.md` that has grown over months: commit
conventions, architecture notes, a note about how tickets are worded, a reminder about a
bug that bit him once. It is good content. It is also invisible to Codex, to Antigravity,
and to OpenCode, none of which reads a file called `CLAUDE.md` (`docs/PROVIDERS.md`, "Entry
files").

He wants to run Codex on this repository for an afternoon, because Claude's queue is
backed up. He starts it. Codex reads `AGENTS.md`, finds nothing useful there, and begins
work with none of the context Pascal spent months writing down. The fix he reaches for
today is to copy the relevant parts of `CLAUDE.md` into `AGENTS.md` by hand, then remember
to keep both in sync afterward. He knows this will drift, the same way
`.claude/rules/git-worktrees.md` already has, independently, in four different
repositories.

With the tool in place, this stops being a copy-paste problem. Pascal keeps one authoring
area in the repository, not tied to any single CLI's file format. When he wants to run a
different CLI, he runs the tool once. It writes `CLAUDE.md`, `AGENTS.md`, and whatever
Antigravity and OpenCode need, as ordinary files inside the same working tree he already
has open. He reviews the diff like any other change and commits it. The next time he
starts Codex, or Antigravity, or OpenCode, in that same checkout, it sees the same
conventions Claude has always seen, just delivered in the shape that CLI expects.

Nothing about this happens outside the repository. Nothing about this depends on the tool
being present later, for anyone who only reads the checkout: the generated files are
committed, ordinary content, exactly like the source they were built from.
