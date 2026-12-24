# Pod visibility follows the same tags as compilation

**Persona:** Pascal, as the operator of Agentflow, deciding which of a repository's
conventions an unsupervised pod should be allowed to see.

**Status:** retired with FR-7 in AINST-51: this tool writes no other tool's
configuration, so which files a pod may see stays a question for the orchestrator's own
configuration (ADR-011, as revised). Kept as the journey that shaped FR-7.

---

Pascal already tags fragments to organize them: which ones matter for this repository at
all, which ones are about testing, which ones are about release process. Separately, in
each repository's own `.agentflow.yaml`, he maintains an `agent_instructions.keep` list
naming which of the repository's rule files an Agentflow pod is allowed to see before its
clone gets pruned. The two lists describe related but not identical questions, and today
he keeps them in sync by hand, repository by repository.

He would rather tag a fragment once, for example as something a human working
interactively needs but a pod should never see (because it assumes a running local dev
server, or a step only a person can confirm), and have both questions answered
from that one tag: whether it is compiled into the repository's output at all, and
whether an unsupervised pod is allowed to read it. Today that is not how it works. Two
places, two edits, and it is easy to update one and forget the other.
