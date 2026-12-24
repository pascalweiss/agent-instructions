# Test fixtures

Committed test input. Tracked in git on purpose: a fresh clone's test suite reads these,
so they are the one thing under this repository's ignore rules that must not be ignored.
Nothing here is generated, and no test writes to this directory. Output a test run
produces goes to the gitignored `.tmp/` instead (`src/test-support/paths.ts`).

Each directory below but one is a stand-in for a target this tool compiles: a root holding
an `.agent-instructions/` authoring area (ADR-007). Usually a repository root; `sample-repo`
is also copied in as a machine source by `copyMachineTarget`, beside a scratch home its
output goes to (`src/test-support/targets.ts`), since an authoring area is the same thing
under either mapping and only the output paths differ (ADR-003).

The exception is `package-skills/`, which is not a target but a package: a directory of
finished skills that a machine source declares (ADR-013).

## `sample-repo/`

The healthy area, and the one the end-to-end compile tests point at (`src/cli.test.ts`
and `src/bin.test.ts`, AINST-6). Kept free of malformed files on purpose, so a broken
fixture never leaks into a test about compilation rather than about loading.

It covers, in one pass: all four capability kinds; both tag spellings (inline
`[a, b]` in `rules/git.md`, indented entries in `rules/block-tags.md`); a fragment with
no frontmatter fields at all, proving the defaults (`rules/defaults.md`); a fragment
directly at the top level rather than in a type directory (`example.md`); and a
`skills/deploy.md` plus `commands/deploy.md` pair sharing a name, which AINST-13
requires to be legal.

**That pair carries one body, byte for byte, which is the whole of FR-11 in a fixture.**
Codex and Antigravity have no command artifact, a skill file being their slash command, so
the two fragments saying different things would mean those two providers reading the
skill's wording and the other two reading the command's. AINST-13 warns about exactly
that, so the healthy area is the shape that warns about nothing, and the warnings are
exercised where they belong: as unit tests, and as one CLI test that drifts the pair
inside a copied target (`src/capability-compiler.test.ts`, `src/cli.test.ts`).

Since AINST-10 it also covers each kind's own frontmatter requirement: `skills/deploy.md`
and `subagents/critic.md` carry the `description` the loader requires of those two kinds,
and `commands/deploy.md` deliberately carries none, since a command is invoked by its
name and the field is optional there. That difference is not drift either: what the
divergence check compares is the body, and a description only where the command authored
one of its own. A rule may not carry one at all, so no fragment here does.

Since AINST-24 the three invoked kinds also carry provider blocks (ADR-009), chosen so the
same area stays warning-free under both mappings, since it is compiled as a machine
source too. The skill has a `claude:` block and an `opencode:` block, which is the pair that
shows the two skill copies differing by their readers: Claude Code's block reaches
`.claude/skills/` alone, OpenCode's reaches both. The subagent has the same pair, each
reaching one file. The command has the pair too since AINST-25 gave OpenCode a
machine-level command file; before that its `opencode:` block would have reached nothing
under `--machine`, which is a warning the healthy area should not produce. The subagent
deliberately carries no `codex:` block, for the mirror reason: Codex gets a subagent file
at machine level only (`docs/PROVIDERS.md`, "Codex: subagents"), so such a block would warn
in a repository.

Since AINST-12 it is also the fixture the Skill/Subagent/Command Compiler runs against,
which is why those fragments earn their place twice over: `skills/deploy.md` exercises the
kind that converges on `.agents/skills/` and needs one extra copy for Claude Code,
`subagents/critic.md` the kind that converges nowhere and needs one file per provider,
with a different frontmatter shape for OpenCode, and for Codex no file in a repository
and a TOML one when compiled as a machine source (AINST-23), and
`commands/deploy.md` the kind that is two files for two providers and none for the other
two.

`notes.txt` and `manifest.json` are both there to be skipped, the first by extension and
the second by name.

## `malformed-area/`

One valid fragment surrounded by broken ones, each covering a distinct failure: no
opening delimiter, an unterminated frontmatter block, an unknown key, an unknown `kind`,
a non-boolean `core`, an empty body, and `.md`, whose whole file name is the
extension so nothing is left to name the fragment with. `valid.md` must still load, which is
what proves one bad file does not take the run down.

AINST-12 added `...md`, whose base name is `..`. It is the same class as `.md` and was
found by reviewing that ticket: a Skill puts a fragment's name in a directory position,
and joining `..` there climbs out of the directory instead of naming something in it.

AINST-10 added three more, one per rule that depends on a fragment's `kind` rather than
on a single line: `core-on-skill.md` (no provider loads a Skill at session start, so
there is no entry file for `core` to place it in), `subagent-no-description.md` (the one
field every provider uses to decide whether to delegate), and `description-on-rule.md`
(the mirror: a rule is loaded as prose and nothing reads a description there). The
refusals that need no file of their own, an empty or repeated `description` among them,
are covered in `src/frontmatter.test.ts` against constructed content instead.

AINST-24 added two for the provider blocks (ADR-009). `block-on-rule.md` is the parser's
refusal: a rule reaches every provider the same way, so it carries no block, and Claude
Code's `paths:` is the block anybody would try first. `bad-blocks.md` is the loader's, and
deliberately breaks two rules at once, a block setting the `name` the file name already
states and two providers that read one skill file disagreeing about a key, so that the
test can show every problem in a fragment's blocks being reported with its own line
rather than only the first.

## `collision-area/`

`rules/git.md` and `shared/git.md`, both `kind: rule`, both deriving the name `git` and
therefore the same output path. Both are refused and both are named; `rules/unaffected.md`
alongside them must still load.

AINST-12 added the second shape of the same problem: `skills/deploy.md` and
`skills/sub/Deploy.md` derive names that differ only in case, which is one output file on
a case-insensitive filesystem and two anywhere else. They sit in different directories
because macOS will not hold both in one.

## `legacy-repo/`

A repository as it looks before this tool is introduced: a hand-written `CLAUDE.md` and
two `.claude/rules/*.md` files, and no authoring area at all. What `init` migrates, in
the test files of the modules onboarding is made of (`src/rule-migration.test.ts` and its
siblings, which copy it through `src/test-support/onboarding.ts`), and the starting point
of the end-to-end `init` then `compile` sequence in `src/cli.test.ts`. The `notes.txt` beside the rules files is there to be left
alone: Claude Code never loads it, so neither does the migration.

The refusals that need a repository to start from (a second entry file, a symlink, a
`paths:`-scoped rule, a name colliding with the entry fragment) are each produced by a
test writing into its own copy of this fixture rather than by a fixture of their own: a
directory per case would be that many things to keep in step for one line of difference
each. The refusals about the target itself, a path that is a file or is not there at all,
need no repository and build nothing.

## `empty-area/`

An authoring area that exists and holds no fragments. Loads successfully as an empty
set, which is not the same case as a missing area (that one is an error telling the user
to create the authoring area, which AINST-7 turns into a message naming `init`).
The `.gitkeep` inside it is what keeps git tracking the directory at all.

It has a second job since AINST-8: every file it compiles to is empty, which makes it the
shortest way to reach a planned write whose two sides are both empty. `node:util`'s `diff`
throws on that pair rather than reporting no difference, so `--check` is run against this
fixture as well as against `sample-repo`.

## `package-skills/`

A package (ADR-013): no authoring area, only finished skills, the way another repository's
`agent-skills/` holds them. `src/package-reader.test.ts` copies it into a scratch home and
declares it in a copy of `sample-repo` compiled as a machine source, and breaks its copy in
one way per refusal; nothing here is malformed.

- `folded/` writes its `description` as a block scalar (`>-` and indented lines), the form
  many hand-written skills use, carries keys only some providers read
  (`allowed-tools`, `disable-model-invocation`, a nested `metadata:`) and a comment line above
  its `name`, all of which a copy keeps byte for byte. Beside `SKILL.md` it holds a plain
  `notes.txt` and `scripts/run.sh`, which the test makes executable in its copy, since no
  fixture here is committed with the bit.
- `quoted/` quotes both its `name` and its `description`, as some third-party skills do.
- `README.md` lies beside the skills and belongs to none of them, and `.drafts/` is a dot
  directory: neither is read, and the `SKILL.md` inside `.drafts/` is not a skill.

## The manifest

`sample-repo/.agent-instructions/manifest.json` carries the schema AINST-5 settled, which
ADR-007 deliberately left to the Output Writer as the first component to write one:

```json
{ "version": 1, "generated": [] }
```

`generated` lists every path the last run produced, relative to the target root and sorted;
`version` is what lets a later schema change be refused rather than misread. The list is
empty because this fixture is never a compiled target: the loader reads the file only to
prove it is skipped by name, and every test that compiles this area copies it to `.tmp/`
and removes the file first (`copyFixtureTarget` in `src/test-support/targets.ts`), so each
starts from a target this tool has never compiled. Two tests are deliberately outside that
rule: `src/compile.test.ts` reads the area here in place, because nothing it does writes
(including its one `compile --check` case, where writing nothing is the very thing being
proved), and `src/fixtures.test.ts` copies it by hand, since proving that a test writes to
its copy and never to the fixture is the whole point of that one. A test needing
a populated manifest writes its own in `.tmp/` too.
