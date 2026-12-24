---
title: "ADR-014: The tool is public on GitHub, published as snapshots of a private repository"
---

# ADR-014: The tool is public on GitHub, published as snapshots of a private repository

**Status:** Accepted

**Date:** 2026-12-23

**Requirements:** NFR-6, NFR-7, NFR-8

---

## Context

The tool was built for Pascal's own repositories, in a private GitLab repository. AINST-62
makes it public, so that Pascal can show what he builds and others can read, install and use it. It
is a workshop report, not a product launch: it need not compete with other tools.

Three facts shape how:

- **The repository was never written for strangers.** Its history was written for private use:
  most of its 111 commit messages carry the key of a ticket nobody outside can open, and its
  older revisions assume knowledge only their author has.
- **The work depends on the private side.** The workflow from ticket to pipeline is built
  around the GitLab repository.
- **The name is taken on npm**, by a similar tool of someone else.

## Options Considered

### The history

| Option | What has to be checked before publishing | What a reader gets |
|---|---|---|
| The existing history, rewritten | every revision of every file and every message | 111 commits that point at a private board |
| A new repository with fresh commits | what is published, and nothing else | a short history, plus the changelog and the ADRs |

Rewriting replaces words in old revisions that the surrounding text was written around, so the
result is neither the real history nor a readable one, and one missed revision is public for
good. The story of the project is told better by the changelog and by the ADRs, which keep
their rejected options.

### Which repository leads

| Option | Changes for the private workflow | A pull request from outside | Two places to work |
|---|---|---|---|
| GitHub leads | everything above moves or is rebuilt | merged with the button | no |
| GitLab leads, a push mirror copies every branch | every commit and branch has to be fit for the public at once | the mirror overwrites it | no |
| GitLab leads, a script publishes snapshots | none | applied by hand | no |

A push mirror makes each push a publication, with no moment at which anything can be checked.
GitHub leading is the natural shape for a project with outside contributors, and this one has
none yet.

### How it is installed

Tried on 2026-12-23 in an empty home directory:

| Option | Result |
|---|---|
| A scoped package on the npm registry | not tried: it needs an account, a token and a publish step to look after |
| `npm install -g git+https://...` | fails with npm 11: the build npm runs in between finds no type definitions |
| `npm install -g <URL of a package>` | works with npm 10 and 11, refused by npm 12 unless `--allow-remote` is given |
| Download the package, then `npm install -g ./file.tgz` | works with npm 11 and 12 |
| Clone, `npm install`, `npm link` | works |

## Decision

**A new GitHub repository, `pascalweiss/agent-instructions`, with a history of its own.** Its
commits carry one identity, Pascal Weiß with GitHub's noreply address.

**The private GitLab repository leads, and a script publishes snapshots of it.** One
publication is one commit whose tree is that of a commit on the private `main`, without the
paths listed below. The script refuses to push when a private name, a secret, a foreign
identity or a dead link is anywhere in the public repository, its complete history included,
or when `npm run check` fails in the tree about to be published. A pull request from outside is
applied to the private repository, credited there and in the publication that carries it
(`CONTRIBUTING.md`).

**A release is a publication that raises the version.** It gets the tag `v<version>` and a
GitHub release with the package `agent-instructions.tgz` attached, built and without install
scripts. The file name carries no version, so the `README.md` can name the latest release once
and for all.

**The name stays, and the tool is not on the npm registry.** A scoped name would work, but a
release asset needs no account and no token, and installs as easily. `README.md` says that the
npm package of this name is a different tool, and `private: true` stays in `package.json`, so
that an `npm publish` by mistake is refused.

**The licence is MIT**, like Pascal's other public tools: the shortest one that lets anybody use
it.

**What is public is everything a reader or contributor can use**: the sources, tests and
fixtures, `experiments/`, which is the evidence behind `docs/PROVIDERS.md`, the changelog,
`AGENTS.md`, and `docs/` with its requirements, journeys, ADRs and architecture. **What stays
private is about running the project on Pascal's machines**: `.claude/`, `.agentflow.yaml`,
`docs/EPICS/`, whose ticket texts the ADRs and the changelog already tell, and `internal/`.

## Consequences

- The private workflow gains one step: every merge that changes a published file is published,
  without a judgement whether it is worth it. After every merge a second command compares the
  public files of the private `main` with `main` on GitHub and fails when they differ or cannot
  be compared, so the two do not drift apart unnoticed.
- Every document outside the private paths is written for the public from now on: it names no
  private host, repository or address.
- Ticket keys and the name Agentflow stay in the texts. They give nothing away, and `README.md`
  explains them.
- An outside contributor does not see their commit merged but applied. If pull requests become
  regular, the question which repository leads is open again.
- The tag `v0.2.0` and its predecessor exist only in the private repository. The first public
  release is `v0.3.0`.
