import assert from "node:assert/strict";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";

import { compileTarget } from "../../src/compile.ts";
import { MACHINE_ROOT_VARIABLE } from "../../src/global-locations.ts";
import { machineTarget, repositoryTarget, type Target } from "../../src/target.ts";
import { makeScratchDir, repoRoot } from "../../src/test-support/paths.ts";
import { locationsFor } from "../../src/test-support/targets.ts";
import {
  duplicateVerdict, expectationsFor, PROVIDERS, SCOPES, type Expectation, type Kind, type Scope,
} from "./outputs.ts";

let scratch: string;
before(() => {
  scratch = makeScratchDir("probe");
});
after(() => {
  rmSync(scratch, { recursive: true, force: true });
});

/** What a compile of the probe's own fixture writes. */
function written(scope: Scope): string[] {
  const root = join(scratch, scope);
  const home = join(scratch, "home");
  cpSync(join(repoRoot, "experiments", "round", "fixtures", scope), root, { recursive: true });
  mkdirSync(home, { recursive: true });
  const target: Target =
    scope === "repository"
      ? repositoryTarget(root)
      : machineTarget(root, locationsFor({ HOME: home, [MACHINE_ROOT_VARIABLE]: root }));
  return compileTarget(target).files.map(({ path }) => path);
}

test("every file the compiler writes for the fixtures has a reader, and every CLI every kind", () => {
  const all: Expectation[] = SCOPES.flatMap((scope) => {
    const paths = written(scope);
    const expectations = expectationsFor(scope, paths);
    assert.deepEqual([...new Set(expectations.map(({ path }) => path))].sort(), [...paths].sort());
    return expectations;
  });
  const kinds: Kind[] = ["rules", "skill", "command", "subagent"];
  for (const scope of SCOPES) {
    for (const provider of PROVIDERS) {
      for (const kind of kinds) {
        // The one gap is the CLI's: Codex reads no subagent file in a repository.
        const expected = !(scope === "repository" && provider === "codex" && kind === "subagent");
        const found = all.some((each) => each.scope === scope && each.provider === provider && each.kind === kind);
        assert.equal(found, expected, `${provider}, ${scope} ${kind}`);
      }
    }
  }
});

test("a written file no CLI is known to read is an error that names it", () => {
  assert.throws(() => expectationsFor("repository", [".newcli/rules/x.md"]), /\.newcli\/rules\/x\.md/);
  assert.throws(() => expectationsFor("machine", ["AGENTS.md"]), /AGENTS\.md \(machine\)/);
});

test("OpenCode is asked about its command file, not about the skill copy made for other CLIs", () => {
  const readers = expectationsFor("repository", [
    ".agents/skills/probe-repo-command/SKILL.md",
    ".opencode/commands/probe-repo-command.md",
  ]);
  assert.deepEqual(
    readers.map(({ provider, kind }) => [provider, kind]),
    [["codex", "command"], ["antigravity", "command"], ["opencode", "command"]],
  );
});

test("the duplicate verdict tells a fixed choice from one that varies", () => {
  const repository = new Set<Scope>(["repository"]);
  const machine = new Set<Scope>(["machine"]);
  const both = new Set<Scope>(["repository", "machine"]);
  assert.deepEqual(duplicateVerdict([both, both]), { ok: true, text: "both copies, in 2 of 2 runs" });
  assert.deepEqual(duplicateVerdict([repository, repository]), {
    ok: true, text: "the repository copy, in 2 of 2 runs",
  });
  assert.deepEqual(duplicateVerdict([repository, machine, repository]), {
    ok: true, text: "varies: the repository copy in 2, the machine copy in 1 of 3 runs",
  });
  assert.equal(duplicateVerdict([repository, new Set()]).ok, false);
  assert.equal(duplicateVerdict([]).ok, false);
});
