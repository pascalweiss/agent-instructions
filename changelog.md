# Changelog

## Unreleased

- **`docs/PROVIDERS.md` is corrected about OpenCode's search paths and about hidden skills**
  (AINST-69), with Codex 0.179.0 and OpenCode 2.0.28. Below the home directory OpenCode
  reads every `AGENTS.md` up to that directory, not only up to the repository's root, and it
  finds a `SKILL.md` at any depth below a skills directory, `.trash/` included. A skill with
  `disable-model-invocation: true` is hidden from the model by OpenCode too, while Codex
  ignores that field and goes by the skill's `agents/openai.yaml`. So check for an
  `AGENTS.md` above your repositories and for leftovers below your skills directories.
  Nothing the tool writes changed, so there is nothing to recompile.
- **`docs/PROVIDERS.md` records an eleventh round, the first in which `npm run probe` asked
  Antigravity** (AINST-66), with agy 1.6.4: it loaded every compiled file meant for it, at
  both levels and without a login. Of a skill that a repository and the machine level both
  have, it lists the repository's copy alone, as OpenCode does. Nothing the tool writes
  changed, so there is nothing to recompile.
- **The public repository tests every change on GitHub Actions**, on Linux and macOS with
  Node 22.18.0, 24 and 26, and `README.md` shows the result beside the latest version, the
  licence and the supported Node versions (AINST-63). The tool itself is unchanged.
- **`npm run probe` checks what the installed CLIs load of the compiled files** (AINST-54).
  In a clone of the repository it compiles two fixtures into a scratch directory, runs Claude
  Code, Codex, Antigravity and OpenCode against them, and names every compiled file meant for
  a CLI that it did not load. Run it after upgrading one of them (`docs/PROVIDERS.md`, "Running a round"). It
  is development tooling and not part of the installed command, so there is nothing to
  recompile.
- **`docs/PROVIDERS.md` records a tenth round** (AINST-54), with Claude Code 2.1.357, Codex
  0.179.0 and OpenCode 2.0.28: each loaded every compiled file it was asked about. A skill of
  one name in a repository and at machine level is listed twice by Codex, while OpenCode
  lists the repository's alone.

## 0.4.0

- **A repository can make Codex's default size limit binding** (AINST-56; ADR-011 revised,
  FR-34). With `{"requireCodexDefaultLimit": true}` in `.agent-instructions/settings.json`,
  `compile` and `compile --check` exit 1 when `AGENTS.md` would be larger than 32768 bytes,
  naming its size and the limit, and write nothing. It is for a repository Codex has to read
  completely where `project_doc_max_bytes` is not raised, and whose rules could otherwise
  grow past the limit unnoticed (`docs/GUIDE.md`, "Make Codex's default limit binding").
  Without the file nothing changes and nothing has to be recompiled. To use it, raise the
  pinned version first or in the same commit: earlier versions ignore the file.
- **An `AGENTS.md` beyond Codex's default limit is a `note:`, no longer a `warning:`**
  (AINST-61; ADR-011 revised). The old line said that Codex reads only the first part of
  the file, on every compile, also where `project_doc_max_bytes` was already raised as
  `docs/GUIDE.md` recommends, and it read as a request to shorten the rules. The note names
  the setting and says that the compiled output is correct. A file larger than the
  recommended 262144 bytes is still a `warning:`. Exit codes and written files are
  unchanged, so there is nothing to recompile; a script that searches the output for the
  old line has to look for `note:`.

## 0.3.0

- **The tool is public**, at `github.com/pascalweiss/agent-instructions`, under the MIT
  licence (AINST-62; ADR-014, NFR-8; ADR-006 and ADR-012 amended). What a compile writes is
  unchanged by this.
  - **Installing** takes one download and `npm install -g`, with the package attached to each
    GitHub release. A clone with `npm link` keeps working. The npm package of the same name is
    a different tool.
  - **`README.md` is short now**, and everything it said about the commands is in
    `docs/GUIDE.md`, which the installed package carries too; working on the code is in
    `CONTRIBUTING.md`. Messages that pointed at the README point at the guide.
  - **The drift check** is documented for GitHub Actions and for any GitLab instance. A
    managed repository that runs the earlier job keeps it.

- **`compile --machine` copies the skills of the packages the machine source declares**
  (AINST-60; ADR-013, FR-28 to FR-33 Implemented). A package is another repository's
  directory of skills, named in `.agent-instructions/packages.json` by a path under `~/`
  (`docs/GUIDE.md`, "Packages").
  - **The copy.** Every file of every package skill, `SKILL.md` and its frontmatter
    included, goes byte for byte and with its executable bit into `~/.claude/skills/`,
    `~/.agents/skills/` and `~/.gemini/config/skills/`. The manifest lists the copies,
    `--check` compares them, and the next compile prunes a skill or package that went.
  - **The refusals.** A malformed declaration, a package that is missing, misplaced or
    holds no skill, a malformed skill, a symlink in a package, and a name shared with a
    skill or command of the source or with another package skill each refuse the compile,
    and nothing is written. A repository's `packages.json` is refused too.
  - **What you have to do.** Nothing, until a machine source declares packages. A machine
    switching from `envi-agent-sync` removes its links first, those in
    `~/.config/opencode/skills/` included: the first compile declaring their packages
    refuses a linked skill directory rather than writing through it.
- **`init` reads a hand-written skill's `name` and `description` correctly when a comment
  line stands above them** (AINST-60). The comment was taken for the value, which refused
  the skill's name as a mismatch or carried the comment into its description; a comment
  after the last key no longer joins that key's value either.
- **A skill's resource file whose path holds a backslash is refused by the loader**, naming
  the fragment (AINST-60). It used to stop the compile with an internal error that named no
  source.
- **AINST-59 is decided: the machine source will declare packages, and `compile --machine`
  will copy their skills** (ADR-013; ADR-002, ADR-003 and ADR-008 amended; FR-28 to
  FR-33 Approved; FR-5 counts the packages as input). A package is another repository's directory of skills, for example envi's
  `agent-skills/`.
  - **The declaration.** The machine source names each package in
    `.agent-instructions/packages.json` by a path under `~/`.
  - **The copy.** A compile copies every package skill verbatim into the same three skill
    directories as the source's own.
  - **The refusals.** A malformed declaration, a missing or empty package, a malformed
    skill, and a name shared with a skill or command of the source or with another package
    skill are each refused, and nothing is written.
  - **What the tool leaves alone.** It never pulls a package, and a repository gets none.
    Keeping a package current is the integrator's work.

  This replaces the links `envi-agent-sync` placed from a per-machine list. AINST-60
  builds it, and **nothing changes for a run until then**.

- **`compile` keeps the executable bit of a skill's resource files** in every provider's
  copy, in a repository and at machine level, as `init` already did when it moves them into
  the resource directory (AINST-58; ADR-010 amended). Until now every copy was written as a
  plain file, so a script the skill runs by path failed with "permission denied". Like git,
  the tool keeps that one bit and nothing else of the mode. `compile --check` now reports
  any generated file whose bit differs from what `compile` writes, with git's `old mode`
  and `new mode` lines, and names a new executable file with `new file mode 100755`, so a
  target compiled by an earlier version shows its script copies as drift once: raise the
  pin and compile again.
- **The machine-level source leaves `~/.claude`**, and every provider directory is an
  output, Claude Code's included (AINST-57; ADR-003 rewritten in place, ADR-007 and
  ADR-008 amended, FR-26 and FR-27). `--machine <source>` now takes a repository of its
  own, outside every provider directory, and writes nothing into it. `~/.claude` as the
  source is refused with a pointer to the new shape, so **a machine has to be onboarded
  again** from a new source. Where Claude Code's directory still holds hand-written files,
  `init --machine <source>` now reads them (`CLAUDE.md`, `rules/`, `skills/`, `commands/`,
  `agents/`) and writes the fragments into the source. Where it was onboarded with the old
  shape, copy `~/.claude/.agent-instructions/` without its `manifest.json` into the new
  source, move aside every file that manifest lists (compiled output, which the next
  compile writes again), delete it, and compile from the new source: nothing reads the old
  manifest, and `init` would refuse the compiled global files as content.
- **New variables, set per machine in the shell's environment.**
  `AGENT_INSTRUCTIONS_MACHINE_ROOT` names the source's main checkout, the only root that
  may write the directories the CLIs read; it has no default, and until it is set every
  live `init --machine` and `compile --machine` is refused with the line to add. Each
  directory a machine-level run writes can be moved by `AGENT_INSTRUCTIONS_CLAUDE_DIR`,
  `_CODEX_DIR`, `_ANTIGRAVITY_DIR`, `_OPENCODE_DIR`, `_AGENTS_DIR` and `_STATE_DIR`, and
  follows the CLI's own `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `OPENCODE_CONFIG_DIR` and
  `XDG_CONFIG_HOME` where those are set, verified in a ninth round against the installed
  CLIs (`docs/PROVIDERS.md`, "Machine-level paths: convergence"). Any other root, a
  worktree above all, runs `compile --check --machine` against the live directories, or
  compiles into a scratch home with every directory variable pointed there.
- **The machine manifest is per machine**, at
  `~/.local/state/agent-instructions/machine-manifest.json` (or `$XDG_STATE_HOME`), no
  longer inside the source, so a pull no longer takes it along and the next compile prunes
  on each machine what was removed upstream. It records where each provider directory was
  and refuses a compile after a variable has moved one. The machine-level reports name
  every file where it is rather than relative to the source.
- `bin/agent-instructions` puts the command on the PATH by adding the clone's `bin/`
  directory, as an alternative to `npm link` (`README.md`, "Install").
- `init` now says that a description it took from a file's text is the first paragraph
  that is not a heading, instead of "as Claude Code does": Claude Code shows the first
  non-empty line, and ADR-008 says where the two differ and why. Nothing it migrates
  changed. A repository needs no recompile for any of this; only the machine level does.

- `docs/PROVIDERS.md` has one section per CLI and aspect, headed like "Codex: limits" or
  "Antigravity: machine-level paths", and the other documents and the source comments cite
  those sections instead of restating what a CLI reads, where, or since which version, so
  a change in a CLI is corrected in one place (AINST-55). Corrected on the way, among
  others: `docs/ARCHITECTURE.md` and `docs/REQUIREMENTS.md` §6 still said Antigravity
  needs a real workspace to load anything, which no longer holds for `AGENTS.md`, and
  ADR-008 and a source comment described a migrated `.claude/skills/` file as one only
  Claude Code reads. Documentation and comments only; nothing a compile renders changed,
  so no recompile is needed.

- `init` now reports a skill, command or subagent file it cannot read with the filesystem
  error it hit, for example `could not onboard <target> (EACCES): ...`, instead of calling
  the file "not valid UTF-8" (AINST-49). The release also carries a split of onboarding's
  code into modules of their own; nothing else `init` or `compile` prints, writes or
  refuses changed, so a managed repository needs no recompile.

- `compile --machine` writes Antigravity's skills, command stand-in skills and subagents
  to `~/.gemini/config/skills/` and `~/.gemini/config/agents/` instead of under
  `~/.gemini/antigravity-cli/` (AINST-53). agy moves the old directories there on its first
  start and, once it has, no longer reads the old skills directory, so on every
  workstation the compiled skills never reached it. No machine had compiled the machine
  level yet, so nothing is migrated: a machine manifest still naming the old paths is
  refused before anything is written or removed, including where agy left the old
  directory as a symlink into `~/.gemini/config/`. `init --machine` now also refuses
  `~/.gemini/AGENTS.md`, `~/.gemini/config/GEMINI.md` and `~/.gemini/config/AGENTS.md`
  while one of them holds content, three further global entry files Antigravity reads and
  no compile writes, and leaves an empty one where it is (ADR-003).

- The design documents no longer rely on OpenCode falling back to `CLAUDE.md`, which
  `opencode 2.x` dropped (AINST-52; ADR-001 and ADR-003 rewritten in place,
  `docs/REQUIREMENTS.md`, UJ-03): both machine-level entry files are written because each
  is its own provider's, and the documents name Antigravity's rules directory wherever
  they said only Claude Code has one. Documentation and comments only; nothing a compile
  renders changed.

- Every provider path re-verified against the CLIs installed now (AINST-47,
  `docs/PROVIDERS.md`, eighth round): `claude 2.1.284`, `codex-cli 0.160.0`, `agy 1.3.3`,
  `opencode 2.0.25`, all in scratch homes outside any repository, nothing placed in a live
  configuration directory. Claude Code and Codex read exactly what the document said.
  Three things changed. Antigravity's global skills directory is `~/.gemini/config/skills/`:
  on its first start agy moves `~/.gemini/antigravity-cli/skills/`, `agents/` and `rules/`
  into `~/.gemini/config/` and records that in `~/.gemini/config/.migrated`, after which
  the old skills directory, the one `compile --machine` writes to, is not read. It also
  reads a second global subagents directory, `~/.gemini/config/agents/`, and three more
  global entry files beside `~/.gemini/GEMINI.md`. OpenCode 2 reads `AGENTS.md` only, at
  both levels, where 1.x fell back to `CLAUDE.md`, and it settles a skill present in
  `.agents/skills/` and `.claude/skills/` the same way every run. Its 1.x listings are
  gone; `opencode api skill.list` against a scratch server replaces `opencode debug skill`
  and names each skill's file. The round added fixtures under `experiments/` and found
  deterministic channels for Claude Code that need no credentials (the `init` event, an
  `InstructionsLoaded` hook, the debug log), and for OpenCode's rules a local endpoint
  posing as its model provider that records the request it sends. The compiler changes
  are follow-up tickets: AINST-53 moves Antigravity's machine-level skills and subagents
  to `~/.gemini/config/`, AINST-52 corrects the design documents that still rely on
  OpenCode's `CLAUDE.md` fallback.

## 0.2.0

The tool names no orchestrator in what it ships, as AINST-46 decided on 2026-10-11, and
the pipeline job in `README.md` now pins `v0.2.0`.

- The default rule `init` writes tells an agent that cannot run `agent-instructions` to
  change no instructions at all and to say in its ticket or merge request that a change is
  needed (AINST-51, ADR-012 as revised, FR-25). It used to name a pod agent and tell it to
  change only the fragment, which left a merge request with stale output red by design.
  The reason now sits in one clause, and the text names no environment an agent runs in.
  `init` writes it for new repositories only; one onboarded earlier changes its own
  `.agent-instructions/rules/agent-instructions.md` to match the quote in `README.md`.

- `AGENTS.pod.md` is withdrawn, and with it the read of `.agentflow.yaml` and the warning
  about a rule kept for one pod's directory (AINST-51, ADR-011 as revised, FR-24 and FR-7
  Retired). Nothing had been configured to read the file. A repository compiled by 0.1.0
  still lists it in its manifest, so its next compile prunes it like any other output the
  tool no longer produces, and `compile --check` passes after that compile; no step by
  hand. The warning about `AGENTS.md` beyond Codex's 32 KiB names `-c` on Codex's command
  line instead of a pod.

## 0.1.0

The first tagged version, `v0.1.0`, which the pipeline job in `README.md` pinned first.

- Managed repositories say their instructions are compiled, and check for drift in their
  pipeline (AINST-48, ADR-012, FR-25, NFR-7). `init` now writes one fragment it does not
  migrate, `.agent-instructions/rules/agent-instructions.md`, a core rule telling every
  agent that the instruction files are compiled and where to change them, so it heads
  `CLAUDE.md` and `AGENTS.md` and reaches a Claude Code or Codex pod whose keep list keeps
  `CLAUDE.md`. A
  repository's own `.claude/rules/` file of that name, compared without case, is migrated
  instead and the run says so; `init --machine` writes none. `README.md` documents a
  pipeline job that clones this repository at a pinned tag, builds it and runs
  `compile --check`, and a release step (version, changelog heading, tag). Verified in a
  throwaway project: green on a compiled repository, red with the diff after a hand edit to
  `CLAUDE.md`. ADR-004's scope boundary is narrowed to "no pipeline file generated or
  maintained", ADR-008 records the default rule.

- Rules reach Codex and Antigravity within their limits, and pods get the keep subset
  (AINST-44, ADR-011, FR-23, FR-24). Every rule fragment now also compiles to
  `.agents/rules/<name>.md` with `trigger: always_on`, core fragments included, which is
  the shape that gets the most rules into Antigravity (24 KB per file, about 60 KB in
  all). A repository whose `.agentflow.yaml` has `agent_instructions.keep` also gets
  `AGENTS.pod.md`, the rules a Claude pod keeps, rendered like `AGENTS.md`; a pod's Codex
  reads it once `AGENTS.md` is pruned, through `project_doc_fallback_filenames`, and
  ignores it while `AGENTS.md` is present. The tool reads `.agentflow.yaml` for that list
  alone, with a line reader rather than a YAML parser, as for frontmatter. Three new
  warnings: `AGENTS.md` beyond Codex's 32 KiB default, naming the setting that raises it;
  rules beyond Antigravity's budget; a rule kept for one pod directory and not the other.
  Verified against the compiled sample: Codex reads `AGENTS.pod.md` with `AGENTS.md`
  removed and the fallback configured, and ignores it otherwise; Antigravity lists the
  compiled rule files with `AGENTS.md` removed. At machine level every rule also goes to
  `~/.gemini/config/rules/<name>.md`, which a probe on this machine showed Antigravity
  loading, where `~/.gemini/antigravity-cli/rules/` beside its global skills is not read.

- ADR-011 decides how rules reach Codex and Antigravity within their limits (AINST-43).
  The sixth verification round measured what the earlier ones had never run: Codex reads
  32 KiB of `AGENTS.md` and then stops, mid-word and silently, unless
  `project_doc_max_bytes` is raised in its own configuration; Antigravity reads 24 KB of
  any rule file and about 60 KB of always-on rules in total, and it has a rules directory
  of its own, `.agents/rules/*.md`, loaded when a file says `trigger: always_on`. The
  first onboardings produced `AGENTS.md` files of 47 to 153 KB. So every rule fragment
  will also become its own file in `.agents/rules/`, Codex's limit is raised where Codex
  is configured, and a repository whose `.agentflow.yaml` keeps a subset of rules for pods
  gets an `AGENTS.pod.md` holding that subset, which a pod's Codex reads through
  `project_doc_fallback_filenames` once `AGENTS.md` is pruned. FR-23 and FR-24 record it as
  Approved; AINST-44 builds it. `docs/PROVIDERS.md` carries the round, including the two
  routes that did not work (`AGENTS.override.md`, an Antigravity agent role naming rules).

- `init` migrates skills, commands and subagents (AINST-41, ADR-008 as amended, FR-22), so
  a project is complete after onboarding rather than only its rules. Each one in Claude
  Code's directories becomes a fragment: the description becomes its field, folded to one
  line where it was a YAML block, every other key goes into a `claude:` block unchanged,
  and a skill's other files go into its resource directory. Where the original has no
  description, the opening paragraph of its text becomes one, which is what Claude Code
  shows anyway, and `init` lists each such case. A symlinked entry is reported as external
  and stays with its source. Everything migrated is claimed, so the first compile replaces
  the originals.
  Dry-run on copies of all seven projects this is for: every one onboards and compiles. The
  58 compiled Claude Code files carry the same frontmatter values as the originals, parsed
  as YAML, and five originals that were not valid YAML, unquoted descriptions containing
  `: `, now are, so a stricter parser than Claude Code's reads them too.

- A command reaches Codex and Antigravity without a skill of its name (AINST-40, ADR-005
  as amended, FR-21). The compiler writes a stand-in skill from the command where those
  two read skills, `.agents/skills/` in a repository and `~/.agents/skills/` plus
  Antigravity's own directory at machine level, with `disable-model-invocation: true` so
  Antigravity keeps it invoked by name. Such a command must carry a description, and the
  loader says so. The warning that such a command reached nobody is gone; the one about a
  same-named skill saying something else stays. Checked against `codex-cli 0.156.1`: a
  command-only fragment appears among the skills in `codex debug prompt-input`.

- A skill can carry supporting files (AINST-39, ADR-010, FR-20). A directory beside the
  fragment with its name, `skills/deploy/` next to `skills/deploy.md`, holds them, and
  every file in it is copied unchanged beside every `SKILL.md` the skill becomes, for
  every provider: two copies in a repository, three at machine level. The loader never
  searches such a directory for fragments, refuses one beside anything but a skill,
  refuses a top-level `SKILL.md` inside it and any symlink. Output content may now be
  bytes: a resource that is valid UTF-8 stays text so `--check` can diff it, anything else
  is copied as bytes, and the Output Writer compares every file as bytes, which is also
  what keeps a second run idempotent for a binary file.

- AINST-26 is decided, against the two priorities Pascal set for moving every project onto
  this tool: every provider sees exactly what Claude Code sees, redundantly where it must,
  and every project is onboarded the same way. ADR-010: a skill's supporting files live in
  a directory beside its fragment and are copied into every skill copy. ADR-005, amended: a
  command with no skill of its name compiles into one for Codex and Antigravity, invoked by
  name only. ADR-008, amended: `init` migrates skills, commands and subagents, and leaves a
  symlinked one with its source. FR-20 to FR-22 record them as Approved; AINST-39 to
  AINST-41 build them.

- `docs/REQUIREMENTS.md` follows the requirement row schema (AINST-27): one row per
  requirement, one sentence with an upper-case BCP 14 verb, the MoSCoW priority that verb
  projects, a status and its traceability, plus a Field Definitions section. No ID was
  renumbered. Requirements that held two behaviours were split, the second half taking the
  next free number and naming its origin: FR-14 (nothing written outside the declared
  locations, from FR-2), FR-15 (the entry-file marking, from FR-4), FR-16 (command files
  for Claude Code and OpenCode, from FR-11), FR-17 to FR-19 (the provider block rules,
  from FR-13) and NFR-6 (installed once per machine, from NFR-2). The path lists and the
  history that had grown inside FR-2, FR-9 and FR-12 moved out of the rows into §4.1, one
  table of every output location per kind and mapping, and §4.2, notes per requirement.
  References elsewhere that meant one of the split-off halves now cite the new ID.

- A consistency sweep after AINST-21 to AINST-25 (AINST-28). A read-only audit of `main`
  found 17 places still describing the state before those changes, and every one is
  corrected. The one a user sees: `init`, when it leaves hand-written skills alone, now
  gives the reasons that remain (files beside `SKILL.md`, symlinks into another
  repository, AINST-26) rather than the frontmatter that ADR-009 made expressible. The
  README's example of an unreached block is now one that still happens (a `codex:` block
  on a subagent compiled into a repository), the sample fixture's command carries an
  `opencode:` block since OpenCode is reached under both mappings, and the counts of
  external files and directories in comments, ADR-005, ADR-007 and ADR-009 match the rows.

- The machine mapping reaches every provider for rules, and both command providers
  (AINST-25, ADR-003 as amended). Two paths had been left unwritten because nothing this
  repository could cite named them, and one run each showed them read:
  `codex-cli 0.156.1` loads `~/.codex/AGENTS.md` at session start, per `codex debug
  prompt-input`, and `opencode 1.15.4` loads `~/.config/opencode/commands/<name>.md`, per
  `opencode debug config`, both against a scratch home with a control that stays empty.
  `compile --machine` now writes every rule into `~/.codex/AGENTS.md` beside OpenCode's and
  Antigravity's global files, and every command into OpenCode's global directory beside
  Claude Code's. `init --machine` claims an empty `~/.codex/AGENTS.md` and refuses one holding content, exactly as it treats the other two.
  Verified end to end the same way: after `init` and `compile` into a scratch home, Codex's
  prompt carried both migrated rules and OpenCode's configuration listed the command.
  The help text now names `~/.codex` among the places `--machine` writes, which it has
  done since AINST-23.

- `compile --machine` writes Codex's personal subagents (AINST-23, ADR-005 as amended,
  FR-12). A subagent fragment now also becomes `~/.codex/agents/<name>.toml`, carrying its
  name, description and body as the `name`, `description` and `developer_instructions`
  that `codex-cli 0.156.1` requires. It is the one artifact this tool writes that is not
  Markdown, and the decision behind it is a principle rather than an exception: a fragment
  reaches every provider with a verified file mechanism for its kind at the scope being
  compiled, in whatever shape that mechanism takes. Nothing changes in a repository, where
  Codex still reads no subagent file.
  The body is a TOML literal string, which needs no escaping and reads in the file as it
  was authored, and falls back to an escaped basic string when it contains `'''` or a
  control character. A `codex:` block on a subagent is TOML too and lands after the three
  required keys, so a block may open a table. Verified the way AINST-19 closed its round:
  the compiled file, with the fallback form and a block, went into a scratch home, and
  `codex exec` printed no agent warning where a deliberately malformed control file beside
  it printed one.
  `externalOutputAreas` is now derived from the machine mapping's rows instead of being a
  third list of the same directories, and its prefix for Codex stops at `~/.codex/agents`,
  since `~/.codex` itself holds Codex's configuration and credentials.

- Provider blocks compile (AINST-24, ADR-009). A skill, command or subagent fragment can
  carry `claude:`, `codex:`, `antigravity:` and `opencode:` blocks, and each block's lines
  reach every file its provider reads, verbatim. So a skill can finally say
  `disable-model-invocation: true` or `allowed-tools: ...` for Claude Code, and the two
  skill copies now differ by exactly their readers' blocks: `.agents/skills/` carries
  Codex's, Antigravity's and OpenCode's, `.claude/skills/` Claude Code's and OpenCode's.
  The loader checks a block against both mappings: refused on a rule, for a provider with
  no file of that kind anywhere (Codex and Antigravity on a command, whose place is the
  skill), for a key the tool writes (`name`, `description`, OpenCode's `mode`), and for two
  readers of one skill file disagreeing about a key. A block reaching nothing under the
  current target, an `opencode:` block on a command compiled with `--machine`, is a
  warning. Every problem in a fragment's blocks is reported with its own line.
  Output for a fragment without a block is byte-identical to before.
  Underneath, each capability mapping became one table of artifact rows naming their
  readers, and the paths, the directories `init` reports, the blocks per file, the
  reserved keys and the warnings are all derived from it. Before, the paths and the
  directories were two lists kept in step by hand; the blocks would have made that five.
  A block's grammar lives in `src/provider-blocks.ts`, which reads top-level keys in YAML
  and, for the one TOML artifact AINST-23 adds, in TOML, and nothing more.

- A fragment may carry frontmatter that only one provider reads (AINST-21, ADR-009, FR-13).
  This is the decision; AINST-24 builds it. A skill, command or subagent fragment gets one
  block per provider, `claude:`, `codex:`, `antigravity:` and `opencode:`, whose lines are
  written verbatim into every artifact that provider reads, in the language of that file.
  Rules accept none, since a rule has to reach every provider the same way. A block may not
  override a field the tool writes, so a fragment's name stays its file's base name.
  The decision rests on a fifth verification round, recorded in `docs/PROVIDERS.md` with
  its fixtures under `experiments/`. Every skill reader tolerates frontmatter it does not
  define; Antigravity honours `disable-model-invocation` although its documentation never
  mentions it; Codex drops a subagent whose TOML carries an unknown key. And the round
  corrects the one before it: OpenCode does deduplicate a skill written to both
  `.claude/skills/` and `.agents/skills/`, but which copy it keeps changes from run to run
  (seven to three over ten runs, at both levels), where AINST-19 had seen one run and
  recorded the survivor as a rule. Harmless while the copies are identical, and the reason
  an `opencode:` block has to go into both.
  ADR-008's outcome for existing skills is unchanged, and its reason moved: the
  frontmatter now has a place, but most hand-written skills carry files beside
  `SKILL.md` or are symlinks into another repository, which AINST-26 has to decide.

- The machine-level skill, subagent and command paths are no longer taken on trust
  (AINST-19). Every one of them was run against an isolated fixture placed at that exact
  path, under a scratch home, with every CLI that has a deterministic listing run against
  each and Claude Code asked per fixture kind; `docs/PROVIDERS.md` carries the matrices,
  the versions and the method. All six paths `--machine` already
  wrote turned out right, which is the boring half. The mapping gained a seventh,
  `~/.gemini/antigravity-cli/agents/<name>/agent.md`: Antigravity's documentation names
  only the `agents/` directory inside a plugin bundle, whose name this tool would have had
  to invent, and the sibling of its global skills directory turns out to be read as well,
  with no workspace. Two findings changed no path and are recorded anyway. Codex reads
  `~/.codex/agents/<name>.toml` in `codex-cli 0.156.1`, the personal path whose project
  counterpart it still ignores, so a Subagent fragment has an artifact there for the first
  time and it is TOML with a `developer_instructions` field, which is a decision about a
  third rendering rather than a path correction and is left to AINST-23. And
  OpenCode deduplicates skills by name across `~/.claude/skills/` and `~/.agents/skills/`,
  the two directories this mapping writes both of, so the duplication it cannot avoid
  costs a reader nothing. The round also produced a technique worth keeping: a
  deliberately malformed fixture makes a CLI name the path it failed to parse, which is a
  deterministic, offline answer to "is this directory read at all" and is what settled
  Codex after two self-reports disagreed with each other.

- `kind: command` fragments compile (AINST-13), which is the last of the four capability
  kinds. A command becomes `.claude/commands/<name>.md` and
  `.opencode/commands/<name>.md`, both of which keep Commands as a mechanism separate from
  Skills, and **nothing at all for Codex and Antigravity**, where a skill file
  auto-converts into the slash command and a second artifact would be one native mechanism
  authored twice (FR-11). The file carries a `description` where the fragment authored
  one, since Claude Code shows it in the command list it injects at session start, which
  `docs/PROVIDERS.md` verifies, and never a `name`, which both providers take from the
  file name. What OpenCode reads out of a command file is not recorded there, so one
  rendering serves both rather than the field being dropped for the provider known to
  read it.
  That absence is not the same as Codex's missing subagent file, and the difference is
  what this ticket is actually about: those two providers do get the content, but only
  through a skill of the same name, and nothing on disk shows when that route is not
  there. So a compile now warns, once per command fragment, when no skill of its name
  exists, and again when one exists whose body has drifted from the command's, or whose
  description has, where the command authored one of its own. A warning withholds no file
  and changes no exit code: every artifact is written either way, and what is reported is
  content that exists and cannot be reached. `--check` prints it too, because "up to
  date" and "reachable everywhere" are different questions and only the first one decides
  that command's verdict.
  The machine-level mapping gained `~/.claude/commands/` and nothing else. It is the one
  kind whose two mappings differ in count rather than only in name: no global command
  path for OpenCode is written down anywhere this repository can cite, not even its
  spelling, so none is invented, and that absence is stated in the mapping rather than
  checked elsewhere. `~/.claude/commands/` itself rested on vendor documentation like the
  five machine paths AINST-12 added, and said so where it was declared; AINST-19 ran it
  and it holds.
  Nothing is set aside any more, so the CLI's message about a fragment that produced
  nothing waits for a fifth kind to be modelled. `compileCapabilities` takes its three
  lists as a named object rather than positionally, since three arguments of one type in
  a row is the call site that invites the wiring mistake its own guard then reports. And
  the sample fixture's `skills/deploy.md` and `commands/deploy.md` now carry one body
  byte for byte, because the healthy area has to be the shape that warns about nothing;
  the warnings are exercised by unit tests and by a CLI test that drifts the pair inside
  a copy.

- `kind: skill` and `kind: subagent` fragments compile. A skill becomes
  `.agents/skills/<name>/SKILL.md`, which Codex, Antigravity and OpenCode all read, plus a
  byte-identical `.claude/skills/<name>/SKILL.md`, since Claude Code discovers no
  `.agents/` path. A subagent becomes one file per provider that has the mechanism,
  because AINST-11 found no convergence for that kind at all: `.claude/agents/<name>.md`,
  `.agents/agents/<name>/agent.md` for Antigravity, and `.opencode/agents/<name>.md`,
  whose frontmatter carries `mode: subagent` and deliberately no `name`, OpenCode taking
  that from the file name. Nothing is produced for Codex, which has no file form of a
  subagent. Every one of those shapes is copied from the fixture that was actually run
  against the CLI rather than from vendor prose. `kind: command` is still set aside and is
  the next ticket; the message saying so now reads the list of compiled kinds instead of
  claiming only rules are.
  The machine-level mapping gained the matching global destinations
  (`~/.claude/skills/`, `~/.claude/agents/`, `~/.agents/skills/`,
  `~/.gemini/antigravity-cli/skills/`, `~/.config/opencode/agents/`). **Those five rested
  on vendor documentation rather than on a fixture placed at that exact path**, unlike
  every repository path here; the code and the docs said so where they declared them,
  since this project has already caught vendor documentation out three times. AINST-19
  ran them and all five hold, so those marks are gone and the evidence is in
  `docs/PROVIDERS.md` beside each path.
  Three rounds of review on this ticket found defects the implementation had introduced
  and one it had inherited, all fixed here rather than deferred. The frontmatter
  serializer is above. Beyond it: a symlinked directory on the way to an output path is
  now refused instead of followed, which had let a compile write and later prune files in
  another tree entirely, a hazard `init` has refused since AINST-7 and `compile` never
  did; two fragment names differing only in case are refused instead of silently
  overwriting each other's output, which had made a compile permanently non-idempotent
  and `--check` permanently red on a case-insensitive filesystem; two output files at one
  path now stop the run rather than one quietly overwriting the other; and `init` reports
  the skill and subagent directories a target already carries, which it neither migrates
  nor claims, so a later compile's refusal is expected rather than surprising. The
  symlink guard moved out of `src/init.ts` into the Output Writer, which is where both
  callers now take it from, and `init`'s own use of it widened to every directory the
  mapping writes rather than the rules directory alone.
  A third round, looking specifically at the code the first two produced, found two more
  of the same shape and both are fixed here. The frontmatter serializer's control-character
  class covered C0 and DEL, and YAML also refuses the C1 block and treats U+0085, U+2028
  and U+2029 as line breaks, so a description carrying one of those still produced a file
  that would not scan; quoting alone does not save them either, since an unescaped U+0085
  folds to a space and a C1 character is refused in any style, so the escapes are now
  exact and reach `\uNNNN` where `\xNN` stops. And the collision key folded case but not
  Unicode normalization, which macOS folds as well, so the NFC and NFD spellings of one
  name were two fragments compiling to one file, with the same permanent loss of
  idempotency the case pair had. Both were found by feeding the output to a real parser
  and by building the pair on the filesystem, not by reading the code.
  Every guard added across the three rounds was then mutation-tested, by removing it and
  checking the suite goes red. Five did not, at that point, and the tests that now cover
  them are in this change: two output files at one path, the manifest half of the symlink
  scan, the `.` half of the name refusal, and the two new lines the CLI prints. The
  round-trip test's own reader restates part of the predicate it checks, so the rendered
  style is asserted separately, where widening or narrowing that predicate is visible
  whatever the reader believes.
  Three questions the reviews raised and this ticket deliberately does not answer are
  work items instead of comments: AINST-19 verifies the machine-level paths empirically,
  AINST-17 decides whether the manifest owns directories, and AINST-18 decides what
  `init` does with existing skills and subagents.
  Two pieces of the Output Writer changed to carry it. A target used to declare the paths
  it may write outside its root as two literal file names, which cannot express one
  artifact per fragment, so it now also declares the directories those live under, kept as
  narrow as each provider's convention allows and with the tail below a prefix still held
  to the same segment check. And a deletion now removes the directory it emptied, walking
  up until something is left: a skill is a directory holding one file, and without that a
  pruned skill left an empty directory nothing would ever report, git tracking none and the
  machine-level output not being in a repository at all.
  The loader now refuses a fragment named `.`, `..`, or one carrying a backslash,
  alongside the empty name AINST-15 already refused. Found while reviewing this ticket, and it is this ticket's own doing:
  the Skill and Subagent compilers are the first to put a fragment's name in a directory
  position, and joining a path normalizes those two segments away before any guard sees
  them, so a file called `...md` compiled to `.agents/SKILL.md`, outside the skills
  directory entirely and claimed in the manifest as this tool's to prune. The Output
  Writer's own `..` check could not catch it, the segment being gone by the time it was
  handed the path, so the name is refused where every compiler benefits at once.
  Shared rendering moved to `src/rendering.ts` ahead of the feature rather than after it:
  the output-file shape, body normalization, and a new frontmatter serializer. The
  serializer is load-bearing rather than tidiness. A fragment's frontmatter is split on
  its first colon only, so an authored description may contain more, and most of this
  machine's own descriptions do; emitted plain, such a value ends the YAML scalar early
  and hands another CLI a file it cannot parse.
  Its first version enumerated the hazards it knew about and got three of them wrong,
  which an adversarial review of this ticket found by feeding the output to a real YAML
  parser: a tab anywhere in a description produced a `SKILL.md` that would not scan at
  all, a carriage return did the same, and a name like `2026-09-13.md` reached the
  provider as a date rather than as the name it was given. It now states what is *safe*
  instead, which is the only form of that predicate that can be complete: a value stays
  unquoted only if it opens with a letter, which is what rules out every numeric, date
  and indicator form at once, and carries no control character and nothing that ends a
  scalar early. Quoting escapes control characters properly, so a tab survives as a tab
  rather than parsing and then folding into a space. The test that would have caught all
  three is there now: a round trip through a small reader that accepts only the two
  styles the serializer emits and refuses everything else, checked against a real parser
  while it was written.
  Several places still asserted the paired `.agents/skills/`/`.agents/agents/`
  convergence that AINST-11 disproved, T10's own acceptance criteria among them, which
  named a Codex TOML artifact as the expected result: FR-12 and §1.2 of
  `docs/REQUIREMENTS.md`, ADR-005's Decision and Consequences, `docs/ARCHITECTURE.md` §3,
  and the epic. All corrected in place with a revision note, ADR-005's Context
  deliberately left as written, since it records what was believed when the decision was
  made. `docs/PROVIDERS.md` gained the machine-level row for `~/.claude/skills/` that was
  missing under a path this tool now writes. (AINST-12)

- Documentation and probe fixtures only, no behaviour change: the Subagent paths in
  `docs/PROVIDERS.md` are now verified rather than assumed, and the answer is that **there is
  no `.agents/` convergence for Subagents at all**. Four providers read four different
  locations: Antigravity `.agents/agents/`, OpenCode `.opencode/agents/`, Claude Code
  `.claude/agents/`, and Codex no subagent file whatsoever. `.agents/agents/` therefore buys
  exactly one provider where `.agents/skills/` buys three, which is the opposite of what the
  Skills result had suggested and the reason the spike existed.
  The Codex finding is a correction, not a confirmation: its documented `.codex/agents/`
  TOML definitions, the three fields they require and the `default`/`worker`/`explorer` built-ins
  describe nothing present in `codex-cli 0.151.0`, which delegates to anonymous agents through
  `spawn_agent` and names them only when they are spawned. Enabling the off-by-default
  `multi_agent_v2` feature changed nothing. So Codex has no artifact a Subagent fragment
  could
  compile to, which is a stronger statement than a differing path.
  One smaller gap closed alongside: OpenCode reads `.claude/skills/`, but not
  `.claude/agents/`, so its Claude compatibility does not extend across capability kinds.
  Four isolated single-variable fixtures were added under `experiments/`, one per candidate
  path, following the probe shape that settled the earlier `.claude/skills/` question rather
  than the compound repository that got it wrong. The round also leaned on self-report far
  less than its predecessors: `opencode agent list`, `agy --new-project agent` and the offline
  `codex debug prompt-input` answer outright. Two CLIs still had to be asked, Claude Code
  because it has no such listing, and Codex to confirm the empty `prompt-input` result, which
  covers the prompt but not the tool schemas. That makes Codex the weakest link in the round
  and the first thing to re-test on a new version, which AINST-19 then did, and it had
  indeed changed. Every claim here is scoped to the four project-level paths fixtured;
  global and personal paths stayed out of scope until AINST-19, and the plugin bundle is
  still out of it. Method and per-provider evidence are in `docs/PROVIDERS.md`.
  No compiler code, per the ticket: AINST-12 was waiting on this answer before committing to
  an output shape, and the answer changes what it has to build. (AINST-11)

- Documentation only, no behaviour change: the fragment format's own documents now describe
  the format AINST-10 actually built. ADR-001's Decision lists `description` alongside
  `tags`, `core` and `kind`, which it enumerates closed, so an author following it no longer
  writes a `kind: skill` fragment the loader refuses. ADR-005 gained the per-kind table it
  had implied throughout: which kinds require, allow and refuse a `description`, and that
  `core: true` rather than `core` is what the three non-rule kinds refuse. Two loose
  sentences were tightened in ADR-001 and in the epic, both of which said no provider loads
  those fragments at session start, where `docs/PROVIDERS.md` is careful to say only the
  body is not loaded; the name and description are, which is precisely what made the new
  field read as a contradiction. Recorded in place rather than as a superseding ADR, with
  the rejected `name` field kept in ADR-005's Options Considered, since AINST-10's
  acceptance criterion asked for one and the format deliberately has none: a fragment's name
  is its file's base name. (AINST-16)

- The Fragment Loader now validates what each capability kind's own frontmatter requires,
  so all four kinds load from one authoring area in one pass rather than three of them
  loading only by not being rejected (FR-10, ADR-005). Two fields changed meaning with
  `kind`, and both used to pass silently. `core: true` is refused on a `kind: skill`,
  `kind: command` or `kind: subagent` fragment: no provider loads one of those fragments'
  bodies at session start, only its name and description, so there is no entry file for
  the flag to place the body in, and accepting it told the author content reached every
  session when nothing read it until the fragment was invoked. That is verified for Skills
  and Subagents in `docs/PROVIDERS.md`, and vendor-documented for Commands on Codex and
  Antigravity, where a skill file is the command. A new `description` field
  is required of a `kind: skill` and a `kind: subagent` fragment, since that is what every
  provider shows to decide whether to invoke one, and a Skill without it is authored
  content nothing can reach. It stays optional for a `kind: command`, which is invoked by
  its name, and is refused on a `kind: rule`, the mirror of the `core` rule: a rule is
  loaded as prose and nothing reads a description there.
  No `name` field was added, though the ticket named one. The name already comes from the
  file's base name (ADR-001, AINST-4) and the collision check runs on kind plus that name,
  which matches every provider anyway (OpenCode's subagent filename becomes the agent
  name, Antigravity's is `.agents/agents/<name>/agent.md`, a Claude Code skill's name is
  its directory). A second source for one name could only diverge from the first, and a
  missing name is already refused where it can actually happen, in a file called `.md`.
  Both `kind`-dependent rules are checked once the whole frontmatter block is read rather
  than where each line is, because `kind` is free to appear after either field, and the
  error still points at the line the author has to change.
  No compiler work: the paths these fragments compile to wait on the AINST-11 spike, which
  has to confirm the `.agents/` convergence for Subagents before anything commits to an
  output shape for them. (AINST-10)

- `agent-instructions compile --machine <path>` compiles Pascal's own machine-level
  instructions, and `agent-instructions init --machine <path>` onboards them. `<path>` is
  the `~/.claude` working copy, which is an ordinary git checkout, so the identical
  Fragment Loader, Rule Compiler and Output Writer run over it and only the destinations
  change (ADR-003): `core` fragments become `~/.claude/CLAUDE.md`, the rest become
  `~/.claude/rules/*.md`, and every rule is rendered inline into OpenCode's own
  `~/.config/opencode/AGENTS.md` and Antigravity's own `~/.gemini/GEMINI.md`, each written
  independently from the same rendering. Nothing is produced for Codex, which has no
  confirmed global convention; the machine mapping simply names no path for it.
  The flag still takes the path rather than assuming `~/.claude`, which keeps the guard
  against an unnamed target and lets the whole mode be tested against a temporary
  directory rather than against the machine's real files.
  Three things ADR-003 had left open were settled here. `~/.gemini/GEMINI.md` had only
  ever been a vendor-documentation claim, so it was verified by running `agy` against the
  file before any code wrote that path: it loads, injected as `<RULE[user_global]>`, and
  unlike Antigravity's workspace files it does so even without a project. The supposed
  OpenCode double read turned out not to exist: at the machine level
  `~/.config/opencode/AGENTS.md` and `~/.claude/CLAUDE.md` are a fallback, exactly as they
  are in a repository, verified by moving one aside and probing again, so both are written
  and OpenCode sees one. And the two destinations outside the target root are reached by
  letting a target declare the closed set of paths it may write outside itself, rather
  than by loosening what a path may look like: they go in the one manifest, relative with
  a leading `..` so it stays correct on every machine the source is cloned on, and
  the idempotency and pruning guarantees hold across the root boundary. `init --machine`
  claims those two when they exist and hold nothing, and refuses and names one that holds
  content, the stance ADR-008 already takes on a second entry file in a repository.
  The manifest now also records which of the two mappings wrote it, as a `scope` field
  beside `version`, and a run whose flag disagrees with it is refused naming the flag.
  Without that the file is ambiguous in the direction that destroys work: every entry a
  repository compile writes is target-relative, so `compile --machine` pointed at a
  repository read them all as its own, pruned its `AGENTS.md` and `.claude/rules/*.md`,
  and wrote two files into the directory above it. The field is written only for a
  machine target and an absent one reads as `repository`, so no existing repository sees
  a diff and the schema version does not move.
  The path `--machine` is given has to be `~/.claude` itself, since the two destinations
  outside the root are reached by stepping out of it: the directory holding the root is
  the home directory as far as this tool is concerned, which is the one part of the
  mapping the person typing the command cannot see in what they typed. Pointed at a
  second clone of the source, or at a repository's own `.claude/` directory, the run
  would otherwise have put two files beside it. The same check catches the mistake the
  other way round, a command without the flag on `~/.claude`, which would read its rules
  from `.claude/rules/` rather than `rules/` and migrate none of them. (AINST-9)

- `agent-instructions compile --check <path>` answers whether a compile would change
  anything, and changes nothing finding out. It exits 0 when the committed output already
  matches the authoring area and non-zero when it does not, naming every file that would
  be written or pruned and printing a unified diff of each file it would write, in the
  form `git diff` prints, hunks and all, so a one-line change in a long `AGENTS.md` does
  not print the whole file.
  A file that is not there yet is diffed against `/dev/null`; a symlinked output path
  says so rather than being followed, since reading through it would compare against a
  different file entirely. It catches the two things nothing else does: an authoring area
  edited and committed without being recompiled, and a generated file somebody edited by
  hand instead of editing the fragment behind it, which is the safety net ADR-007 relies
  on for a manifest that deliberately carries no content hashes. Nothing is written, to
  the target or to a temporary location either: the Output Writer already decides what a
  run would change by reading only, so the check renders that plan and the command
  returns before the write rather than undoing one. ADR-004 and `docs/ARCHITECTURE.md`
  said "compile into a temporary location", written before any of the pipeline existed;
  both were corrected, with the rejected shape kept in the ADR's Options Considered. No
  CI configuration is authored for anything: calling the command from a pipeline is each
  repository's own choice. (AINST-8)
- `agent-instructions init <path>` onboards a repository that predates this tool. It
  turns `CLAUDE.md`'s content into one `core: true` fragment and each
  `.claude/rules/*.md` file into its own `core: false` fragment, and it deletes and
  modifies nothing, so the repository still reads exactly as it did when the command
  finishes. It also writes `.agent-instructions/manifest.json` claiming every path it
  read from, without which the first `compile` would refuse every file the migration
  just used as its source. A file added by hand after onboarding is still unlisted and
  still refused, so that guard is narrowed rather than removed. `compile` against a
  repository with no authoring area now names `init` as the next step instead of
  telling the user to build the directory themselves. `init` refuses rather than
  guessing wherever the repository holds something it cannot classify honestly: a
  second entry file (`AGENTS.md`, `GEMINI.md` or `.claude/CLAUDE.md`), a rules file
  scoped with `paths:` frontmatter, a symlinked source file or rules directory, a
  rules file whose name collides with the entry fragment's, a source that is not valid
  UTF-8, a target that is not a directory, or an authoring area that already exists. A
  Claude Code `@path` import is migrated rather than refused, since Claude Code goes on
  expanding it, but every one is named: in `AGENTS.md` the line is only text. (AINST-7)
- `agent-instructions compile <path>` runs the whole pipeline against a repository:
  it loads that repository's `.agent-instructions/` authoring area, renders its
  `kind: rule` fragments, and writes `AGENTS.md`, `CLAUDE.md` and `.claude/rules/*.md`
  into the same working tree. The path is required and never defaults to the current
  directory. A run reports every file it wrote or removed, says so plainly when there
  was nothing to do, and names the fragments of the other kinds it read and set aside,
  so a `kind: skill` fragment producing nothing is visibly deliberate rather than
  missed. A repository with no authoring area is refused with a message naming what to
  create, and an authoring area holding a malformed fragment refuses the whole run
  rather than compiling the rest: the broken fragment produces no output file, so a
  partial write would prune the file it produced last time. Verified end to end by
  running the built command against a fixture repository from outside it, which is
  also what shows a target needs nothing installed inside it. Compiling sixty
  fragments takes a few milliseconds, the first time NFR-5 has been checked rather
  than assumed. (AINST-6)
- The Output Writer puts compiled output into a target working tree. It writes only the
  files whose content actually differs, so a second run against an unchanged authoring
  area leaves every file untouched, the manifest included. It removes what a previous
  run produced and this one no longer does, and it refuses, naming every path at once,
  rather than overwriting a file that `.agent-instructions/manifest.json` does not list.
  That manifest now has a schema, `{ "version": 1, "generated": [...] }`, which ADR-007
  had deliberately left to whichever component wrote one first. A `CLAUDE.md` that is
  still a symlink onto `AGENTS.md` is replaced rather than written through, so the old
  shape ADR-001 retired cannot silently redirect a write. (AINST-5)
- ADR-001 justified producing no `GEMINI.md` partly with "only the plain `gemini`
  provider would need it", which reads as though the file belonged to the retired Gemini
  CLI. It does not: Antigravity is a rewrite of that CLI, kept its `~/.gemini/` home, and
  reads `GEMINI.md` itself. The decision is unchanged, its stated reason is now the
  correct one (Antigravity already reads `AGENTS.md` in a workspace), and `ARCHITECTURE.md`
  no longer reads as if the machine-level `~/.gemini/GEMINI.md` contradicted it. The
  three consequences this has for AINST-9, all of them arising from this ticket's
  write-side guard, are recorded on that ticket and in `docs/EPICS`. (AINST-5)

- A fragment file whose whole name is its extension, for example a file called
  `.md`, is refused by the loader and named, instead of compiling to
  `.claude/rules/.md`, a dot-file no provider loads. Fixed alongside a NUL byte that
  had been sitting in the loader's own source since AINST-3: it compiled and passed
  every test, but made git treat the file as binary, so it produced no diff, no blame
  and no merge resolution. A test now guards against either returning. (AINST-15)
- The output model changed before any compiler existed (ADR-001, revised): every
  provider now gets its own full native structure, rendered independently. `CLAUDE.md`
  is an ordinary generated file rather than a symlink to `AGENTS.md`, no pointer lines
  are produced, and every rule reaches every provider at session start. The frontmatter
  field `deterministic` is gone; `core: true|false` (default `false`) replaces it and
  says only whether a rule belongs in Claude Code's entry file or in its rules
  directory. An existing area written with `deterministic` fails to load until the
  field is renamed. (AINST-4)
- The Rule Compiler renders `kind: rule` fragments: `CLAUDE.md` from the `core: true`
  fragments, one `.claude/rules/<name>.md` per `core: false` fragment, and `AGENTS.md`
  from every rule fragment, core first. It renders and names files without writing
  them; writing is AINST-5. (AINST-4)
- The `agent-instructions` command can be installed on a machine from a clone of this
  repository (`npm install && npm run build && npm link`). It reports its own version and
  its usage. (AINST-14)
- The Fragment Loader reads an `.agent-instructions/` authoring area: it walks it
  recursively, parses each fragment's frontmatter (`kind`, `core`, `tags`),
  skips `manifest.json` and every non-markdown file, and returns every fragment of every
  capability kind in a stable order. A malformed fragment is reported by file and line
  without dropping its valid neighbours, and two fragments of the same kind that would
  compile to the same output path are refused with both named. (AINST-3)
