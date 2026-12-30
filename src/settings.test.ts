import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";

import { run } from "./cli.ts";
import { AUTHORING_AREA } from "./fragments.ts";
import type { Environment } from "./machine-locations.ts";
import { CODEX_DEFAULT_DOC_BYTES, CODEX_RECOMMENDED_DOC_BYTES } from "./rule-compiler.ts";
import { SETTINGS_FILE } from "./settings.ts";
import { makeScratchDir } from "./test-support/paths.ts";
import { copyMachineTarget, filesIn, snapshot } from "./test-support/targets.ts";

/*
 * The settings end to end (FR-34, ADR-011), through the CLI: what the setting changes is
 * an exit code, a message and whether anything is written.
 */

const scratch = makeScratchDir("settings");

after(() => {
  rmSync(scratch, { recursive: true, force: true });
});

const ON = JSON.stringify({ requireCodexDefaultLimit: true });

let next = 0;

/** A target whose one rule makes `AGENTS.md` exactly `bytes` long. */
function targetOf(bytes: number, settings?: string): string {
  const root = join(scratch, `target-${(next += 1)}`);
  mkdirSync(join(root, AUTHORING_AREA), { recursive: true });
  writeRule(root, bytes);
  if (settings !== undefined) writeSettings(root, settings);
  return root;
}

function writeRule(root: string, bytes: number): void {
  writeFileSync(
    join(root, AUTHORING_AREA, "long.md"),
    `---\nkind: rule\n---\n\n${"x".repeat(bytes - 1)}\n`,
  );
}

function writeSettings(root: string, settings: string): void {
  writeFileSync(join(root, AUTHORING_AREA, SETTINGS_FILE), settings);
}

function runCli(args: string[], env: Environment = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(args, { out: (line) => out.push(line), err: (line) => err.push(line) }, env);
  return { code, out: out.join("\n"), err: err.join("\n") };
}

test("an AGENTS.md of exactly the limit compiles, and one byte more is refused", () => {
  const root = targetOf(CODEX_DEFAULT_DOC_BYTES, ON);
  assert.equal(runCli(["compile", root]).code, 0);
  assert.equal(readFileSync(join(root, "AGENTS.md")).length, CODEX_DEFAULT_DOC_BYTES);
  assert.equal(runCli(["compile", "--check", root]).code, 0);

  writeRule(root, CODEX_DEFAULT_DOC_BYTES + 1);
  const before = snapshot(root);
  for (const args of [["compile", root], ["compile", "--check", root]]) {
    const { code, out, err } = runCli(args);
    assert.equal(code, 1);
    assert.equal(out, "");
    assert.match(err, /AGENTS\.md would be 32769 bytes, more than the limit of 32768 bytes/);
    assert.match(err, /settings\.json/);
  }
  assert.deepEqual(snapshot(root), before);
});

// What a pipeline meets when the output was committed before the setting was.
test("--check fails on a committed output that is current and too large", () => {
  const root = targetOf(CODEX_DEFAULT_DOC_BYTES + 1);
  assert.equal(runCli(["compile", root]).code, 0);
  assert.equal(runCli(["compile", "--check", root]).code, 0);

  writeSettings(root, ON);
  assert.equal(runCli(["compile", "--check", root]).code, 1);
});

test("the setting also refuses a file past the recommended limit", () => {
  const { code, err } = runCli(["compile", targetOf(CODEX_RECOMMENDED_DOC_BYTES + 1, ON)]);
  assert.equal(code, 1);
  assert.match(err, /262145 bytes, more than the limit of 32768/);
});

test("without the setting, or with it off, the size stays a note", () => {
  for (const settings of [undefined, "{}", '{"requireCodexDefaultLimit": false}']) {
    const { code, out, err } = runCli([
      "compile",
      targetOf(CODEX_DEFAULT_DOC_BYTES + 1, settings),
    ]);
    assert.equal(code, 0);
    assert.equal(err, "");
    assert.match(out, /^note: AGENTS\.md is 32769 bytes\./m);
  }
});

test("settings that are not the expected shape refuse the compile and write nothing", () => {
  const cases: [string, RegExp][] = [
    ["{", /is not valid JSON/],
    ["[]", /does not hold an object/],
    ['{"requireCodexDefaultlimit": true}', /the key "requireCodexDefaultlimit"/],
    ['{"requireCodexDefaultLimit": "true"}', /something other than true or false/],
    ['{"requireCodexDefaultLimit": null}', /something other than true or false/],
  ];
  for (const [settings, says] of cases) {
    const root = targetOf(100, settings);
    const before = snapshot(root);
    for (const args of [["compile", root], ["compile", "--check", root]]) {
      const { code, err } = runCli(args);
      assert.equal(code, 1, settings);
      assert.match(err, says);
      assert.ok(err.includes(SETTINGS_FILE));
    }
    assert.deepEqual(snapshot(root), before);
  }
});

test("a symlinked settings file is refused rather than followed", () => {
  const root = targetOf(100);
  writeFileSync(join(root, "elsewhere.json"), ON);
  symlinkSync(join(root, "elsewhere.json"), join(root, AUTHORING_AREA, SETTINGS_FILE));

  const { code, err } = runCli(["compile", root]);
  assert.equal(code, 1);
  assert.match(err, /settings\.json is a symlink, not a file/);
});

test("a machine source can require the limit too", () => {
  const machine = copyMachineTarget(scratch, "sample-repo", "machine");
  writeRule(machine.root, CODEX_DEFAULT_DOC_BYTES);
  writeSettings(machine.root, ON);

  const { code, err } = runCli(["compile", "--machine", machine.root], machine.env);
  assert.equal(code, 1);
  assert.match(err, /more than the limit of 32768 bytes/);
  assert.deepEqual(filesIn(machine.home), []);
});
