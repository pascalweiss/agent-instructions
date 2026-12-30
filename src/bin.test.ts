import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { after, test } from "node:test";

import { MANIFEST_PATH } from "./output-writer.ts";
import { makeScratchDir, repoRoot } from "./test-support/paths.ts";
import { copyFixtureTarget, filesIn } from "./test-support/targets.ts";
import { readPackageVersion } from "./version.ts";

/**
 * The tests that run the emitted artifact rather than the sources. Everything else
 * exercises `run()` in process, which proves the logic but not the build, the `bin`
 * entry, or the shebang. `npm run check` builds first, so these never skip there; a
 * bare `npm test` on a clean checkout skips them rather than failing.
 */
const builtBin = join(repoRoot, "dist", "bin.js");

function runBuiltBin(args: string[]) {
  return spawnSync(process.execPath, [builtBin, ...args], {
    encoding: "utf8",
    // Deliberately somewhere unrelated to both this repository and the target: the
    // installed command has to work from wherever it happens to be run (NFR-6).
    cwd: tmpdir(),
  });
}

test("the built CLI prints the package version and exits 0", (t) => {
  if (!existsSync(builtBin)) {
    t.skip("dist/bin.js is absent; run npm run build (or npm run check)");
    return;
  }

  const result = runBuiltBin(["--version"]);

  assert.equal(result.status, 0);
  assert.equal(result.stdout.trim(), readPackageVersion());
  assert.equal(result.stderr, "");
});

test("the built CLI keeps its executable bit across a rebuild", (t) => {
  if (!existsSync(builtBin)) {
    t.skip("dist/bin.js is absent; run npm run build (or npm run check)");
    return;
  }

  // npm sets this bit once, when the package is linked. A rebuild replaces the file
  // and tsc emits it without the bit, which leaves the globally linked command
  // failing with "permission denied" until it is linked again; the build script
  // restores it, and this is what notices if that ever stops happening.
  assert.notEqual(statSync(builtBin).mode & 0o111, 0);
});

test("the built CLI reports an unknown option and exits non-zero", (t) => {
  if (!existsSync(builtBin)) {
    t.skip("dist/bin.js is absent; run npm run build (or npm run check)");
    return;
  }

  const result = runBuiltBin(["--nonsense"]);

  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /nonsense/);
});

const scratch = makeScratchDir("bin");

after(() => {
  rmSync(scratch, { recursive: true, force: true });
});

/**
 * The other way onto the PATH: a directory holding a shim that imports the build, for a
 * machine that adds a directory to the PATH rather than running `npm link` (CONTRIBUTING.md). Run by name through a PATH holding nothing else of this repository, and
 * through a symlink to it, from an unrelated directory.
 */
const pathShim = join(repoRoot, "bin", "agent-instructions");

test("the PATH shim runs the build by name, also through a symlink", (t) => {
  if (!existsSync(builtBin)) {
    t.skip("dist/bin.js is absent; run npm run build (or npm run check)");
    return;
  }
  assert.notEqual(statSync(pathShim).mode & 0o111, 0, "the shim is not executable");

  const linked = join(scratch, "linked-bin");
  mkdirSync(linked, { recursive: true });
  symlinkSync(pathShim, join(linked, "agent-instructions"));

  for (const directory of [join(repoRoot, "bin"), linked]) {
    const result = spawnSync("agent-instructions", ["--version"], {
      encoding: "utf8",
      cwd: tmpdir(),
      env: {
        ...process.env,
        PATH: [directory, dirname(process.execPath), "/usr/bin", "/bin"].join(delimiter),
      },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), readPackageVersion());
  }
});


/**
 * The whole ticket in one test: the installed command, compiling a real repository,
 * from outside both that repository and this one.
 *
 * The in-process tests in `src/cli.test.ts` cover the same pipeline in more cases and
 * far more cheaply. What only this one proves is that the built artifact carries the
 * pipeline at all, and that a target needs nothing installed inside it (NFR-2): the
 * fixture holds fragments and nothing else, and the file list below is what it still
 * holds afterwards, with no vendored copy and no configuration of the tool's own.
 */
test("the built CLI compiles a fixture repository end to end", (t) => {
  if (!existsSync(builtBin)) {
    t.skip("dist/bin.js is absent; run npm run build (or npm run check)");
    return;
  }

  const target = copyFixtureTarget(scratch, "sample-repo", "sample-repo");

  const result = runBuiltBin(["compile", target]);

  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  assert.match(result.stdout, /AGENTS\.md/);

  assert.deepEqual(filesIn(target), [
    ".agent-instructions/commands/deploy.md",
    ".agent-instructions/example.md",
    ".agent-instructions/manifest.json",
    ".agent-instructions/notes.txt",
    ".agent-instructions/rules/block-tags.md",
    ".agent-instructions/rules/defaults.md",
    ".agent-instructions/rules/git.md",
    ".agent-instructions/skills/deploy.md",
    ".agent-instructions/subagents/critic.md",
    ".agents/agents/critic/agent.md",
    ".agents/rules/block-tags.md",
    ".agents/rules/defaults.md",
    ".agents/rules/example.md",
    ".agents/rules/git.md",
    ".agents/skills/deploy/SKILL.md",
    ".claude/agents/critic.md",
    ".claude/commands/deploy.md",
    ".claude/rules/block-tags.md",
    ".claude/rules/defaults.md",
    ".claude/rules/git.md",
    ".claude/skills/deploy/SKILL.md",
    ".opencode/agents/critic.md",
    ".opencode/commands/deploy.md",
    "AGENTS.md",
    "CLAUDE.md",
  ]);

  const read = (path: string) =>
    readFileSync(join(target, ...path.split("/")), "utf8");

  assert.match(read("CLAUDE.md"), /^# Example fragment/);
  assert.doesNotMatch(read("CLAUDE.md"), /# Git conventions/);
  assert.match(read("AGENTS.md"), /# Git conventions/);
  assert.match(read(".claude/rules/git.md"), /^# Git conventions/);
  assert.deepEqual(JSON.parse(read(MANIFEST_PATH)).generated, [
    ".agents/agents/critic/agent.md",
    ".agents/rules/block-tags.md",
    ".agents/rules/defaults.md",
    ".agents/rules/example.md",
    ".agents/rules/git.md",
    ".agents/skills/deploy/SKILL.md",
    ".claude/agents/critic.md",
    ".claude/commands/deploy.md",
    ".claude/rules/block-tags.md",
    ".claude/rules/defaults.md",
    ".claude/rules/git.md",
    ".claude/skills/deploy/SKILL.md",
    ".opencode/agents/critic.md",
    ".opencode/commands/deploy.md",
    "AGENTS.md",
    "CLAUDE.md",
  ]);
});

test("the built CLI refuses a target with no authoring area", (t) => {
  if (!existsSync(builtBin)) {
    t.skip("dist/bin.js is absent; run npm run build (or npm run check)");
    return;
  }

  // A directory that exists and was never onboarded, which is the case the message is
  // written for; a path that is not there at all gets its own message.
  const target = join(scratch, "not-onboarded");
  mkdirSync(target, { recursive: true });

  const result = runBuiltBin(["compile", target]);

  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /does not exist/);
});

/**
 * The other half of the ticket through the built artifact: onboarding a repository that
 * predates this tool, then compiling it.
 *
 * `src/cli.test.ts` covers the sequence in far more cases. What only this one proves is
 * that `dist/init.js` ships and is reachable from the installed command, and that the
 * manifest `init` seeds is the one the built compile then reads.
 */
test("the built CLI onboards a legacy repository and then compiles it", (t) => {
  if (!existsSync(builtBin)) {
    t.skip("dist/bin.js is absent; run npm run build (or npm run check)");
    return;
  }

  const target = copyFixtureTarget(scratch, "legacy-repo", "legacy-repo");
  const read = (path: string) =>
    readFileSync(join(target, ...path.split("/")), "utf8");
  const entryBefore = read("CLAUDE.md");

  const onboarded = runBuiltBin(["init", target]);
  assert.equal(onboarded.status, 0, onboarded.stderr);
  assert.equal(onboarded.stderr, "");

  const compiled = runBuiltBin(["compile", target]);
  assert.equal(compiled.status, 0, compiled.stderr);
  assert.equal(compiled.stderr, "");

  assert.deepEqual(filesIn(target), [
    ".agent-instructions/manifest.json",
    ".agent-instructions/rules/agent-instructions.md",
    ".agent-instructions/rules/core.md",
    ".agent-instructions/rules/git.md",
    ".agent-instructions/rules/testing.md",
    ".agents/rules/agent-instructions.md",
    ".agents/rules/core.md",
    ".agents/rules/git.md",
    ".agents/rules/testing.md",
    ".claude/rules/git.md",
    ".claude/rules/notes.txt",
    ".claude/rules/testing.md",
    "AGENTS.md",
    "CLAUDE.md",
  ]);
  // The originals are what they were, behind the default rule that now heads the entry
  // file (ADR-012); beyond that the compile added AGENTS.md and Antigravity's rules.
  assert.ok(read("CLAUDE.md").endsWith(`\n${entryBefore}`));
  assert.ok(read("AGENTS.md").includes(entryBefore));
});

test("the built CLI refuses to onboard a repository twice", (t) => {
  if (!existsSync(builtBin)) {
    t.skip("dist/bin.js is absent; run npm run build (or npm run check)");
    return;
  }

  const target = copyFixtureTarget(scratch, "legacy-repo", "legacy-repo-twice");
  assert.equal(runBuiltBin(["init", target]).status, 0);

  const result = runBuiltBin(["init", target]);

  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /already/);
});

/**
 * `--check` through the built artifact, for the one thing the in-process tests cannot
 * show: the exit code a shell or a CI job actually sees (ADR-004). `src/cli.test.ts`
 * covers what the report says.
 */
test("the built CLI exits 1 on drift and 0 once the target is compiled", (t) => {
  if (!existsSync(builtBin)) {
    t.skip("dist/bin.js is absent; run npm run build (or npm run check)");
    return;
  }

  const target = copyFixtureTarget(scratch, "sample-repo", "sample-repo-check");
  const before = filesIn(target);

  const drifted = runBuiltBin(["compile", "--check", target]);
  assert.equal(drifted.status, 1);
  assert.equal(drifted.stderr, "");
  assert.match(drifted.stdout, /is out of date/);
  assert.deepEqual(filesIn(target), before, "--check wrote into the target");

  assert.equal(runBuiltBin(["compile", target]).status, 0);

  const clean = runBuiltBin(["compile", "--check", target]);
  assert.equal(clean.status, 0, clean.stderr);
  assert.match(clean.stdout, /would change nothing/);
});
