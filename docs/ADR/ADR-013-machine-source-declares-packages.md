---
title: "ADR-013: The machine source declares packages, and the compile copies their skills"
---

# ADR-013: The machine source declares packages, and the compile copies their skills

**Status:** Accepted

**Date:** 2026-10-17

**Requirements:** FR-28, FR-29, FR-30, FR-31, FR-32, FR-33, FR-5, FR-6, FR-9, FR-12, FR-20

---

## Context

**Two mechanisms write into the same machine-level skill directories:**

- `compile --machine` writes the skills compiled from the machine source (ADR-003).
- `envi-agent-sync`, a script in `envi`, links in the skill directories of every source
  listed in `ENVI_AGENT_SKILL_SOURCES`: envi's own `agent-skills/`, two directories of the
  third-party `mattpocock-skills`, and the skill directory of one more repository.

ADR-008, as amended in AINST-26, chose that split on purpose: a skill linked from another
repository stays with its source, and the script that places the link extends it to every
provider (AINST-42). **Three defects showed once both ran on three machines (AINST-38):**

- **envi is both a package and the distributor of every other package.** It ships skills
  of its own, and it decides how every other repository's skills reach the CLIs.
- **What a machine gets is not versioned.** The list of sources lives in envi's
  per-machine configuration, outside every repository, so two machines can differ without
  anything showing it, and did.
- **Two writers avoid each other only because their names happen not to collide.**
  - For a name both claim, the outcome depends on which came first. If the compile came
    first, the script keeps the real directory and silently does not deliver that
    package skill. If the link came first, the next compile is refused outright, because
    it refuses a symlinked directory on the way to an output (ADR-008).
  - Nothing checks the links. No `--check` sees them, and a link into a source dropped
    from the variable stays behind.
  - The script also links into `~/.config/opencode/skills`, a directory this tool does
    not write, because OpenCode reads the other two (`docs/PROVIDERS.md`, "OpenCode:
    machine-level paths").

**Pascal decided on 2026-10-16 that integration belongs to the integrator, not to the
tools.** A tool repository ships its agent instructions as content, the machine source
declares which tools it includes, and this tool does the distribution. Four parts of that
are settled and not reopened here:

- **`envi-agent-sync` goes.** Keeping it as the distributor is rejected, and it is removed
  once this tool integrates packages.
- **A package ships content only.** That is a directory of skills, each `<name>/SKILL.md`
  plus resources, in the open Agent Skills format every provider reads
  (`docs/PROVIDERS.md`, "Skills"). It holds nothing provider-specific and names neither
  this tool nor any machine source.
- **The integrator declares its packages**, versioned in its own repository. This tool
  reads that declaration and names no package itself.
- **A tool ships skills, not always-on rules.** A skill's description is the part every
  session loads, so the always-loaded budget grows by one description per skill rather
  than by a rule body per tool.

**What follows answers the questions that leaves:**

- where the declaration lives and how it names a package;
- how a package's skills reach the providers;
- what happens to their frontmatter;
- what a collision does;
- whether repositories get packages too;
- whether the tool prints where it resolved everything.

## Options Considered

### How a package's skills reach the providers

| Option | Outcome |
|---|---|
| `envi-agent-sync` links them, as since AINST-42 | Rejected (Pascal, 2026-10-16) |
| This tool links them | Rejected |
| The machine source vendors them, copied in or as submodules | Rejected |
| **This tool copies them, like a skill of its own** | Chosen |

**`envi-agent-sync` links them.** This is the state the decision replaces, with the three
defects the Context lists.

**This tool links them.** One writer instead of two, and a change in a package would be
live at once. Rejected for three reasons:

- The Output Writer refuses a symlink on the way to any output, because every write and
  every prune below one lands in another tree (ADR-008, `docs/ARCHITECTURE.md` §3). Here
  that tree would be the package's own checkout.
- `--check` could not diff a link against anything.
- The manifest would record a path whose content it never saw.

**The machine source vendors them.** Each package's skills are either copied into the
authoring area as fragments, or added as a git submodule. Either way they are versioned
to the commit. Rejected for both forms:

- A copy forks a skill from the place it is maintained, which is the reason ADR-008 left
  linked skills with their source.
- A submodule is a second checkout of a repository every machine already has (`~/.envi`
  above all). It is also pinned to a commit that every change in the package then has to
  raise.

**This tool copies them.** The compile reads each declared package and writes its skills
into the machine's skill directories like a skill of its own. Chosen: there is one writer,
and everything it writes is recorded in the manifest, pruned when gone and compared by
`--check`. That is exactly how ADR-010 already treats a skill's resource files.

### Where the declaration lives, and how it names a package

| Option | Versioned | Needs the network | Outcome |
|---|---|---|---|
| A variable per machine, like `ENVI_AGENT_SKILL_SOURCES` | No | No | Rejected |
| A repository URL and a version, fetched by the tool | Yes | Yes | Rejected |
| **A file in the authoring area, naming each package by a path under the home directory** | Yes | No | Chosen |

**A variable.** This is what `ENVI_AGENT_SKILL_SOURCES` is, and it is the second defect
the Context lists.

**A repository and a version.** The most reproducible option, since every machine would
get the same commit. Rejected:

- The tool would clone and fetch, and it contacts no network and synchronizes no
  repository (NFR-3, `docs/ARCHITECTURE.md` §1).
- Every package is already a checkout on each machine, kept current by whoever keeps that
  machine current.

**A file in the authoring area.** Versioned with the machine source, reviewed in its
worktree like any fragment, and read by the compile that uses it. A path under the home
directory works on every machine although the home differs (`/Users/...` on one,
`/home/...` on another), and it names a checkout that already exists there.

Within that option, two smaller choices:

- **JSON rather than YAML or a fragment.** The tool has no runtime dependencies and so no
  YAML parser (ADR-009), and its manifest is JSON already. A fragment kind `package` was
  not considered further: a package is not a capability, has no body, and becomes no file
  of its own (ADR-005).
- **A path to the directory that holds the skills, not to the repository.** The convention
  is `agent-skills/` at a package's root, and a third-party repository does not follow it:
  `mattpocock-skills` keeps its skills in several directories below `skills/`, of which
  a machine may want only some. A path to the directory that holds the skills works for both
  without a second rule.

### What happens to a package skill's frontmatter

| Option | Outcome |
|---|---|
| Normalised per provider, as a fragment with provider blocks | Rejected |
| **Copied verbatim, `SKILL.md` and every other file** | Chosen |

**Normalised per provider.** The package's frontmatter would be read into a fragment, and
each key the format does not model sorted into a provider block (ADR-009). Rejected:

- A package names no provider, by decision, so which provider a key such as
  `allowed-tools` is meant for would be this tool's guess. ADR-009 refused to let the tool
  make exactly that guess.
- It would also need the general YAML parser this package does not have, for values
  ADR-009 deliberately never reads.

**Copied verbatim.** The package is already in the format every provider reads, so the
tool's job is placement only.

### What a collision does

| Option | Outcome |
|---|---|
| The first source wins, as `envi-agent-sync` decides | Rejected |
| The machine source's own skill wins | Rejected |
| **Refused, naming both sources** | Chosen |

Either winner shadows a skill without a word, and AINST-46 settled that a skill name has
exactly one source on a machine. A refusal is what the loader already does with two
fragments of one name (`docs/ARCHITECTURE.md` §3, "Fragment Loader").

### Whether a missing package is skipped

Skipping a package that is not there, with a warning, would look gentler. Rejected: the
manifest lists the package's skills from the last compile, so the compile that skips it
prunes them from every provider. A clone missing on one machine would then silently
remove skills there. A refusal costs the run and loses nothing.

### Whether repositories get packages too

| Option | Outcome |
|---|---|
| Both scopes | Rejected for now |
| **The machine level only** | Chosen |

A repository's output is committed, and has to be reproducible wherever the repository
is compiled. That includes `compile --check` in its pipeline (NFR-7, ADR-012), where no
home directory holds a package. It also includes any other workstation or worktree, where
the package's checkout may be at another commit or missing. Sharing across repositories
is FR-8's question, which ADR-002 deferred, and which needs a git-native mechanism if it
is wanted at all.

**ADR-002 is left for repositories.** Its decision stands there unchanged, and an
amendment there says that the machine level now reads packages under this decision.

### Whether the tool prints where it resolved everything

AINST-38 found the provider directories spelled out again outside this tool, in two
places: a hook that protects generated files, and a one-time switch script. It asked whether an `agent-instructions locations --machine` command should
print them. **Not built**, for four reasons:

- The manifest already records where every provider directory was when it was written
  (ADR-007, as amended in AINST-57). A reader that finds the manifest learns the rest from
  it, and finding it repeats only the state directory's three steps.
- The package declaration lives in the machine source, which is the hook's own repository.
- The switch script is one-time and goes.
- A hook that ran the command would start Node on every edit.

Revisit when a second reader needs the resolution, or when the hook has to know more of
it than the state directory.

## Decision

**The machine source declares its packages in `.agent-instructions/packages.json`, and
`compile --machine` copies every skill of every declared package, byte for byte, into
every machine-level skill directory, as it places a skill of its own.**

```json
{
  "packages": [
    { "path": "~/.envi/agent-skills" },
    { "path": "~/dev/mattpocock-skills/skills/engineering" }
  ]
}
```

### The declaration

- **It lies at the top level of the authoring area**, and only a machine-level compile or
  check reads it. It is not a fragment: the Fragment Loader reads fragments by their `.md`
  extension and does not see it.
- **Each package is an object with a `path`.** An object rather than a bare string, so
  that a field added later does not change the shape of every entry. Leaving one skill of
  a package out would be such a field. Refused:
  - any other key;
  - a file that is not this shape;
  - a path declared twice.
- **A path starts with `~/`**, and it is resolved against the home directory the run's
  defaults lie under (FR-26), so a run aimed at a scratch home reads the packages of that
  home. An absolute path is refused, since it would hold on one machine only, and so is a
  path without `~/`.
- **A package is refused when it is, holds or lies inside the machine source or a
  directory the run writes.** Read from an output, each compile would copy what the last
  one wrote. Read from the machine source, a skill would have two sources in one
  repository.

### A package

- **A package is a directory of skills.** Each subdirectory is one skill, named by its
  directory. Files beside the subdirectories (a `README.md`, for example) are not part of
  any skill and are left alone, and so is every entry whose name starts with a dot.
  - **A package that holds no skill is refused**, since a mistaken path would otherwise
    deliver nothing without a word.
  - **So is a package with a `SKILL.md` at its top level.** That is a single skill
    declared in place of the directory that holds it, and the message says to declare
    the parent directory.
- **A skill is valid when its `SKILL.md` exists and opens with frontmatter holding a
  `name` equal to its directory's, and a `description`.**
  - Those are the two fields every provider requires (`docs/PROVIDERS.md`, "Skills:
    frontmatter beyond name and description"). The tool reads those two top-level keys and
    nothing else, the way ADR-009 reads a block: a `key:` line at the base indentation,
    with the further-indented lines after it belonging to it.
  - **A `description` is present when its line carries a value**, a block indicator such
    as `>-` included, or when indented lines follow it. Packages in use write all three
    forms.
  - **A `name` is compared as a plain or quoted scalar.**
  - Its name obeys the rules a fragment's name does (`docs/ARCHITECTURE.md` §3, "Fragment
    Loader").
  - A symlink inside a skill is refused, as inside a resource directory (ADR-010).
- **A declared package that is missing, or that holds an invalid skill, refuses the
  compile, and nothing is written.** The message names the declaration, the package and
  the skill.

### Copying

- **Every file of a package skill is copied byte for byte with its executable bit**,
  `SKILL.md` included. It goes into each skill directory of the machine mapping: Claude
  Code's, the shared one and Antigravity's (`docs/REQUIREMENTS.md` §4.1).
  - The rule is ADR-010's rule for a resource file, applied to the whole skill.
  - The files are ordinary output: recorded in the manifest, pruned when the skill or the
    package goes, compared by `--check`, and refused on a collision with a file the
    manifest does not list (ADR-007).
- **The frontmatter is never changed.** No field is added, removed or reordered, and a
  package skill carries no provider block: what a package says, every provider of every
  copy reads. So a field one provider defines reaches the others, as it does through a
  link today. `disable-model-invocation`, for example, hides the skill from Antigravity as
  well as from Claude Code (`docs/PROVIDERS.md`, "Skills: frontmatter beyond name and
  description").
- **A change in a package reaches the providers with the next compile.** A link made it
  live at once. A copy waits for the compile, which is what lets `--check` show the change
  first.

### Collisions

**A package skill refuses the compile, naming both sources, when its name equals a skill
or command of the machine source, or another package skill, in the same package or in
another.**

- Names are compared the way the loader compares fragment names, with case and Unicode
  normalization folded, since it is the output paths that have to differ.
- A command counts, because Codex and Antigravity receive it as a skill of its name
  (FR-21), which would land on the package skill's files.
- A subagent does not count: it is written to directories of its own.

### What the tool does not do

- **It never fetches, pulls or writes a package.** It reads the checkout as it finds it.
  Keeping a package current is the integrator's work, done before the compile.
- **It reads no package in a repository.** A `packages.json` in a repository's authoring
  area is refused with a pointer to this decision. Ignoring it would make it look like a
  declaration that took effect.
- **It prints no resolved locations.** The last option above gives the reasons.

### The integrator draws the trust boundary

A compile activates whatever a package's checkout holds, so whatever updates that
checkout decides what becomes active. A skill is instructions an agent acts on, so a change
to a package deserves the review any other instruction gets, before the compile that makes it
active. How much review that is depends on whose package it is: one from a repository of
one's own was reviewed where it was merged, a third party's was not.

The tool knows neither kind and enforces neither. The line is drawn where a checkout is
updated, which is the integrator's work (CDEF-32).

## Consequences

- **One writer for every machine-level skill directory.** `envi-agent-sync` goes, and envi
  becomes a package like any other, declared by the machine source.
- **What a machine gets is versioned** in the machine source and reviewed in its worktree,
  where `compile --check --machine` shows every package skill a change adds or removes.
- **A package skill reaches exactly the directories an own skill does**, so when a
  provider's directory moves (AINST-53), both move. `~/.config/opencode/skills`, which
  only the links used, is no longer written.
- **Every machine needs every declared package cloned before its compile**, since a
  missing one refuses. Setting up a machine names them.
- **A collision that `envi-agent-sync` resolved quietly now stops the compile**, and it is
  resolved at a source: an own skill renamed, or a package not declared. Leaving one skill
  of a package out is not offered until it is needed; the object shape of an entry leaves
  room for it.
- **The switch on a machine that has the links is ordered.** The links have to go before
  the first compile that declares their packages. That compile refuses a symlinked
  directory on the way rather than writing through it into the package.
  - `compile --check --machine` is refused the same way while the links exist. The change
    that declares the packages is therefore tried in a scratch home before its merge, and
    checked against the live directories once a machine has been switched.
  - Links in `~/.config/opencode/skills` lie in no directory a compile writes, so nothing
    refuses them. They have to be removed with the others, or OpenCode reads them beside
    the copies (`docs/PROVIDERS.md`, "OpenCode: machine-level paths").
- **Both neighbouring decisions keep their decision and gain an amendment.**
  - ADR-002 holds for repositories only.
  - ADR-003's compiler is unchanged, and the machine target gains one input a repository
    has not, read by a component only it has. That is the way the machine mapping already
    has rows the repository mapping has not.
  - A machine source that declares packages and is compiled without `--machine` is
    refused (FR-32), where ADR-003 had it compiled as a repository.
- **Where the work happens:**
  - AINST-60 builds it.
  - The machine source declares its packages in CDEF-32.
  - `envi-agent-sync` leaves envi in CDEF-33.
