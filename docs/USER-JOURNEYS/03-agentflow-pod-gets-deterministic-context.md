# An Agentflow pod under Antigravity actually gets the right context

**Persona:** Pascal, as the operator of Agentflow, for a repository whose provider is
Antigravity.

---

A ticket on a repository's board gets claimed. The pod that picks it up runs under
the Antigravity provider, in a disposable clone with no access to anything outside the
repository it just cloned. What it sees is whatever is committed in that checkout, and
nothing else.

Before this tool existed, whether Antigravity's pod actually received the repository's
real conventions depended on accidents of which file happened to exist and which CLI
happened to read it. A hand-written `CLAUDE.md` with no `AGENTS.md` counterpart meant the
pod saw nothing repository-specific at all. Even with the right files in place, a
convention that only exists as an unreferenced file under `.claude/rules/` reaches Claude
for free, because Claude scans that directory on its own, but reaches Antigravity only if
something it does read happens to name that file's path, and even then only if it decides
to open it (`docs/PROVIDERS.md`, "Rules directories").

With the tool, this stopped being left to chance. Every rule fragment in the authoring
area is rendered into every provider's own full native structure: for Claude, into
`CLAUDE.md` or the rules directory it scans on its own; for Antigravity, into `AGENTS.md`
and, one file per rule, into the rules directory it has as well (ADR-011). There is no
per-fragment choice to get wrong, because there is nothing to choose: what Claude sees at
session start, Antigravity sees at session start, as far as its own budget for always-on
rules reaches. The ticket gets implemented against the same
load-bearing conventions regardless of which provider happened to pick it up, and Pascal
did not have to reason about this, repository by repository, by hand.
