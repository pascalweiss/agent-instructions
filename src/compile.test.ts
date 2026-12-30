import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";

import { run } from "./cli.ts";
import { AuthoringProblemsError, compileTarget } from "./compile.ts";
import { MissingAuthoringAreaError } from "./fragments.ts";
import { machineTarget, repositoryTarget } from "./target.ts";
import { textOf } from "./test-support/content.ts";
import { fixturesRoot } from "./test-support/paths.ts";
import { locationsFor, snapshot } from "./test-support/targets.ts";

/**
 * Every case here reads a committed fixture and writes nothing, so these run against
 * `test/fixtures/` directly rather than against a copy. The last one runs the whole
 * `--check` command for that reason rather than in spite of it: writing nothing is
 * exactly what it has to prove (`test/fixtures/README.md`).
 */
function fixture(name: string): string {
  return join(fixturesRoot, name);
}

test("a healthy area renders every provider's artifact for every compiled kind", () => {
  const compiled = compileTarget(repositoryTarget(fixture("sample-repo")));

  // Rules first, then each skill's two copies, each command's two and each subagent's
  // three, a fragment at a time. `.opencode/skills/` is deliberately absent:
  // `.agents/skills/` already reaches OpenCode, so a third copy would buy nothing. The
  // two that are written do both reach OpenCode, which no mapping satisfying Codex and
  // Claude Code can avoid. No Codex or Antigravity command path is absent for that
  // reason: they have none, a skill file being their command (FR-11,
  // `src/capability-compiler.ts`).
  assert.deepEqual(
    compiled.files.map((file) => file.path),
    [
      "AGENTS.md",
      "CLAUDE.md",
      ".claude/rules/block-tags.md",
      ".claude/rules/defaults.md",
      ".claude/rules/git.md",
      // Antigravity's one file per rule, core ones included, in authoring order
      // (ADR-011).
      ".agents/rules/example.md",
      ".agents/rules/block-tags.md",
      ".agents/rules/defaults.md",
      ".agents/rules/git.md",
      ".agents/skills/deploy/SKILL.md",
      ".claude/skills/deploy/SKILL.md",
      ".claude/commands/deploy.md",
      ".opencode/commands/deploy.md",
      ".claude/agents/critic.md",
      ".agents/agents/critic/agent.md",
      ".opencode/agents/critic.md",
    ],
  );
});

// ADR-003 made literal: one authoring area, one rendering, two sets of paths. The
// same fixture is compiled twice here, and only the path column differs. Rendering reads
// nothing outside the area, so the machine target's directories are never looked at.
test("the machine target renders the same area onto each CLI's own global paths", () => {
  const area = fixture("sample-repo");
  const machine = compileTarget(machineTarget(area, locationsFor({ HOME: "/nonexistent" })));

  assert.deepEqual(
    machine.files.map((file) => file.path),
    [
      ".config/opencode/AGENTS.md",
      ".gemini/GEMINI.md",
      ".codex/AGENTS.md",
      ".claude/CLAUDE.md",
      ".claude/rules/block-tags.md",
      ".claude/rules/defaults.md",
      ".claude/rules/git.md",
      // Antigravity's global rules directory, one file per rule (ADR-011).
      ".gemini/config/rules/example.md",
      ".gemini/config/rules/block-tags.md",
      ".gemini/config/rules/defaults.md",
      ".gemini/config/rules/git.md",
      ".claude/skills/deploy/SKILL.md",
      ".agents/skills/deploy/SKILL.md",
      ".gemini/config/skills/deploy/SKILL.md",
      ".claude/commands/deploy.md",
      ".config/opencode/commands/deploy.md",
      ".claude/agents/critic.md",
      ".gemini/config/agents/critic/agent.md",
      ".config/opencode/agents/critic.md",
      ".codex/agents/critic.toml",
    ],
  );

  const repository = compileTarget(repositoryTarget(area));
  const bodyOf = (files: typeof machine.files, path: string) =>
    files.find((file) => file.path === path)?.content;

  // Same content, different names: nothing about a rule depends on the scope.
  assert.equal(
    bodyOf(machine.files, ".gemini/GEMINI.md"),
    bodyOf(repository.files, "AGENTS.md"),
  );
  assert.equal(
    bodyOf(machine.files, ".claude/rules/git.md"),
    bodyOf(repository.files, ".claude/rules/git.md"),
  );
  // And nothing about a skill or a subagent does either.
  assert.equal(
    bodyOf(machine.files, ".agents/skills/deploy/SKILL.md"),
    bodyOf(repository.files, ".agents/skills/deploy/SKILL.md"),
  );
  assert.equal(
    bodyOf(machine.files, ".config/opencode/agents/critic.md"),
    bodyOf(repository.files, ".opencode/agents/critic.md"),
  );
  // Commands have the same two rows under both mappings since AINST-25 found OpenCode's
  // global commands directory, and the same content in each.
  assert.equal(
    bodyOf(machine.files, ".claude/commands/deploy.md"),
    bodyOf(repository.files, ".claude/commands/deploy.md"),
  );
  assert.equal(
    bodyOf(machine.files, ".config/opencode/commands/deploy.md"),
    bodyOf(repository.files, ".opencode/commands/deploy.md"),
  );
  // And Codex's global rules file carries the same body as every other `AGENTS.md`.
  assert.equal(
    bodyOf(machine.files, ".codex/AGENTS.md"),
    bodyOf(repository.files, "AGENTS.md"),
  );
});

test("only the core fragments reach CLAUDE.md, and every rule reaches AGENTS.md", () => {
  const compiled = compileTarget(repositoryTarget(fixture("sample-repo")));
  const content = new Map(
    compiled.files.map((file) => [file.path, textOf(file.content)]),
  );

  assert.match(content.get("CLAUDE.md") ?? "", /# Example fragment/);
  assert.doesNotMatch(content.get("CLAUDE.md") ?? "", /# Git conventions/);

  const agents = content.get("AGENTS.md") ?? "";
  for (const heading of [
    "# Example fragment",
    "# Block-style tags",
    "# Defaults",
    "# Git conventions",
  ]) {
    assert.ok(agents.includes(heading), `AGENTS.md is missing ${heading}`);
  }
});

test("every kind now compiles, and none of them reaches the rule output", () => {
  const compiled = compileTarget(repositoryTarget(fixture("sample-repo")));

  // Since AINST-13 nothing is set aside: all four kinds produce output, and the CLI's
  // message about a fragment that produced nothing waits for a fifth kind to exist
  // (`src/compile.ts`, `COMPILED_KINDS`).
  assert.deepEqual(compiled.setAside, []);

  // The command fragment and the skill fragment share a name and both open with
  // "# Deploy" (FR-11), so the entry files are checked instead: a skill's body has no
  // business being inlined into either of them, whichever fragment it came from.
  for (const path of ["AGENTS.md", "CLAUDE.md"]) {
    const content = textOf(
      compiled.files.find((file) => file.path === path)?.content ?? "",
    );
    assert.ok(
      !content.includes("# Deploy"),
      `a skill or command fragment reached ${path}`,
    );
  }
});

// The healthy fixture is the fused shape FR-11 asks for: one name, two kinds, one body.
// A warning here would mean the fixture had drifted, not that the check had.
test("the healthy area warns about nothing", () => {
  assert.deepEqual(
    compileTarget(repositoryTarget(fixture("sample-repo"))).warnings,
    [],
  );
});

// The warning is about the two providers a command never reaches, and those are the same
// two under either mapping even though the file count is not, so one text serves both and
// must stay true of both (`src/capability-compiler.ts`).
test("the fusion warnings are the same under both mappings", () => {
  const area = fixture("sample-repo");

  assert.deepEqual(
    compileTarget(machineTarget(area, locationsFor({ HOME: "/nonexistent" }))).warnings,
    compileTarget(repositoryTarget(area)).warnings,
  );
});

test("an empty area renders two empty entry files rather than failing", () => {
  const compiled = compileTarget(repositoryTarget(fixture("empty-area")));

  assert.deepEqual(compiled.files, [
    { path: "AGENTS.md", content: "" },
    { path: "CLAUDE.md", content: "" },
  ]);
  assert.deepEqual(compiled.setAside, []);
  assert.deepEqual(compiled.warnings, []);
  assert.deepEqual(compiled.notes, []);
});

test("a malformed fragment refuses the whole run and names every problem", () => {
  // Refusing rather than compiling the valid remainder is the point: the broken
  // fragment produces no output file, so a partial write would prune the file it
  // produced last time (see the class comment in src/compile.ts).
  assert.throws(
    () => compileTarget(repositoryTarget(fixture("malformed-area"))),
    (error: unknown) => {
      assert.ok(error instanceof AuthoringProblemsError);
      for (const named of [
        "bad-core.md",
        "core-on-skill.md",
        "description-on-rule.md",
        "empty-body.md",
        "no-frontmatter.md",
        "subagent-no-description.md",
        "unknown-key.md",
        "unknown-kind.md",
        "unterminated.md",
      ]) {
        assert.ok(error.message.includes(named), `${named} is not named`);
      }
      return true;
    },
  );
});

test("a colliding pair refuses the run even though both files parse", () => {
  assert.throws(
    () => compileTarget(repositoryTarget(fixture("collision-area"))),
    (error: unknown) => {
      assert.ok(error instanceof AuthoringProblemsError);
      assert.match(error.message, /rules\/git\.md/);
      assert.match(error.message, /shared\/git\.md/);
      return true;
    },
  );
});

test("a target with no authoring area raises the loader's own error", () => {
  assert.throws(
    () => compileTarget(repositoryTarget(fixture("no-such-target"))),
    MissingAuthoringAreaError,
  );
});

/**
 * The one place `--check`'s central promise is proved against the committed fixtures
 * themselves rather than against a copy: a run that writes nothing can safely be
 * pointed at a directory no test is allowed to write to (`test/fixtures/README.md`).
 *
 * It goes through the CLI rather than through `describeDrift`, because what is being
 * proved is that the command as a whole reaches its verdict without touching anything,
 * not that the renderer is pure.
 */
test("compile --check against the fixtures themselves leaves every one of them alone", () => {
  const target = fixture("sample-repo");
  const before = snapshot(target);

  const out: string[] = [];
  const err: string[] = [];
  const code = run(["compile", "--check", target], {
    out: (line) => out.push(line),
    err: (line) => err.push(line),
  });

  // Every output file is missing here, so there is drift by construction; the fixture
  // is input, never a compiled target.
  assert.equal(code, 1);
  assert.deepEqual(err, []);
  assert.match(out.join("\n"), /would write\s+AGENTS\.md/);

  assert.deepEqual(snapshot(target), before, "a --check run wrote into test/fixtures/");
});
