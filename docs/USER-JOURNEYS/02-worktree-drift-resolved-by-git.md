# A drift between worktrees is resolved by git, not by the tool

**Persona:** Pascal, working in two worktrees of the same repository on different
branches, per the project's own worktree-per-ticket convention.

---

Pascal is implementing two tickets in parallel, each in its own worktree, each on its own
branch. One ticket touches the authoring area for instructions directly, adding a new
convention about how error messages should read. The other ticket does not touch
instructions at all, but was branched from `main` before the first ticket's change landed.

He finishes the first ticket, merges it into `main`. Later, he rebases the second
ticket's branch onto the now-updated `main`. Git shows him exactly what it always shows
for any other file: the second branch's worktree did not have the new convention, `main`
now does, and after the rebase, it does too. There is nothing special about this being an
instructions file. No merge tool, no sync daemon, no separate conflict-resolution flow
belonging to this tool intervenes. If both branches had touched the same fragment in
incompatible ways, git would have shown a normal conflict marker, resolved the normal way.

Once the rebase is done, Pascal runs the tool again in that worktree. It regenerates
`CLAUDE.md`, `AGENTS.md`, and the others from whatever the authoring area now says, which
is whatever git has just settled it to say. The tool never had an opinion about which
branch's version of a convention should win. It only ever turns today's already-resolved
source into today's provider-native output.
