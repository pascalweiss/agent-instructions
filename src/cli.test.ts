import assert from "node:assert/strict";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";

import { run, USAGE, type CliStreams } from "./cli.ts";
import { DEFAULT_RULE_BODY, DEFAULT_RULE_NAME } from "./default-rule.ts";
import { AUTHORING_AREA } from "./fragments.ts";
import { MANIFEST_PATH } from "./output-writer.ts";
import { makeScratchDir } from "./test-support/paths.ts";
import {
  copyFixtureTarget,
  filesIn,
  isExecutableAt,
  snapshot,
} from "./test-support/targets.ts";
import { readPackageVersion } from "./version.ts";

interface Captured {
  streams: CliStreams;
  out: string[];
  err: string[];
}

function capture(): Captured {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    streams: { out: (line) => out.push(line), err: (line) => err.push(line) },
  };
}

test("--version prints the version declared in package.json", () => {
  const captured = capture();

  const code = run(["--version"], captured.streams);

  assert.equal(code, 0);
  assert.deepEqual(captured.out, [readPackageVersion()]);
  assert.match(captured.out[0] ?? "", /^\d+\.\d+\.\d+/);
});

test("-v is accepted as the short form of --version", () => {
  const captured = capture();

  assert.equal(run(["-v"], captured.streams), 0);
  assert.deepEqual(captured.out, [readPackageVersion()]);
});

test("--help prints the usage text and exits successfully", () => {
  const captured = capture();

  assert.equal(run(["--help"], captured.streams), 0);
  assert.deepEqual(captured.out, [USAGE]);
  // The tool names no orchestrator in what it ships (AINST-51).
  assert.doesNotMatch(USAGE, /\bpods?\b|agentflow/i);
});

test("an unknown option fails with a message and the usage text", () => {
  const captured = capture();

  assert.equal(run(["--nonsense"], captured.streams), 1);
  assert.equal(captured.out.length, 0);
  assert.match(captured.err.join("\n"), /nonsense/);
  assert.ok(captured.err.includes(USAGE));
});

test("no arguments fails with the usage text, naming no command to run", () => {
  const captured = capture();

  assert.equal(run([], captured.streams), 1);
  assert.deepEqual(captured.err, [USAGE]);
});

/*
 * Everything below runs the `compile` command against a copy of a committed fixture in
 * the gitignored scratch directory. The fixture itself is never written to.
 */

const scratch = makeScratchDir("cli");

after(() => {
  rmSync(scratch, { recursive: true, force: true });
});

let nextTarget = 0;

/** A fresh copy of `sample-repo`, as a target this tool has never compiled. */
function sampleTarget(): string {
  return copyFixtureTarget(scratch, "sample-repo", `target-${(nextTarget += 1)}`);
}

function read(root: string, relativePath: string): string {
  return readFileSync(join(root, ...relativePath.split("/")), "utf8");
}

test("compile writes both entry files and one rules file per non-core rule", () => {
  const target = sampleTarget();
  const captured = capture();

  assert.equal(run(["compile", target], captured.streams), 0);
  assert.deepEqual(captured.err, []);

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

  assert.match(read(target, "CLAUDE.md"), /# Example fragment/);
  assert.doesNotMatch(read(target, "CLAUDE.md"), /# Git conventions/);
  assert.match(read(target, "AGENTS.md"), /# Git conventions/);
  assert.match(read(target, ".claude/rules/git.md"), /^# Git conventions/);
});

test("compile reports every artifact it wrote, of every kind", () => {
  const target = sampleTarget();
  const captured = capture();

  run(["compile", target], captured.streams);
  const report = captured.out.join("\n");

  assert.match(report, /wrote\s+AGENTS\.md/);
  assert.match(report, /wrote\s+\.claude\/rules\/git\.md/);
  assert.match(report, /wrote\s+\.agents\/skills\/deploy\/SKILL\.md/);
  assert.match(report, /wrote\s+\.opencode\/commands\/deploy\.md/);
  assert.match(report, /wrote\s+\.opencode\/agents\/critic\.md/);
  assert.ok(captured.out.includes(`  wrote   ${MANIFEST_PATH}`));
  // Nothing is set aside since AINST-13 compiled the fourth kind, and the healthy
  // fixture is the fused shape, so it warns about nothing either.
  assert.doesNotMatch(report, /set aside/);
  assert.doesNotMatch(report, /warning:/);
});

/*
 * The two gaps a command fragment can leave on Codex and Antigravity, which have no
 * command artifact of their own (FR-11). Every file is still written, so what these
 * assert is the report rather than the output.
 */

// ADR-005, as amended in AINST-26: without a skill of its name a command reaches Codex
// and Antigravity as a skill of its own, so it has to say what it is for.
test("a command with no skill of its name needs a description, and then becomes one", () => {
  const target = sampleTarget();
  rmSync(join(target, AUTHORING_AREA, "skills", "deploy.md"));

  const refused = capture();
  assert.equal(run(["compile", target], refused.streams), 1);
  assert.match(
    refused.err.join("\n"),
    /commands\/deploy\.md is kind: command with no description, and no kind: skill/,
  );

  const command = join(target, AUTHORING_AREA, "commands", "deploy.md");
  writeFileSync(
    command,
    readFileSync(command, "utf8").replace("kind: command\n", "kind: command\ndescription: Deploys.\n"),
  );
  const captured = capture();
  assert.equal(run(["compile", target], captured.streams), 0);
  assert.doesNotMatch(captured.out.join("\n"), /warning:/);

  const skill = read(target, ".agents/skills/deploy/SKILL.md");
  assert.match(skill, /^description: Deploys\.$/m);
  assert.match(skill, /^disable-model-invocation: true$/m);
  // Claude Code reads the command file, which is still written, and no skill copy.
  assert.ok(existsSync(join(target, ".claude", "commands", "deploy.md")));
  assert.equal(existsSync(join(target, ".claude", "skills", "deploy")), false);
});

test("a command whose body has drifted from its skill's is reported by --check too", () => {
  const target = sampleTarget();
  writeFileSync(
    join(target, AUTHORING_AREA, "commands", "deploy.md"),
    "---\nkind: command\n---\n\nSomething else entirely.\n",
    "utf8",
  );
  run(["compile", target], capture().streams);

  const captured = capture();
  // Up to date and still warning: the two are different questions, and only the first
  // decides the exit code (`src/cli.ts`).
  assert.equal(run(["compile", "--check", target], captured.streams), 0);
  const report = captured.out.join("\n");

  assert.match(report, /is up to date/);
  assert.match(report, /warning: .*their bodies differ/);
});

test("a large AGENTS.md is a note in both modes and changes no exit code", () => {
  const target = sampleTarget();
  writeFileSync(
    join(target, AUTHORING_AREA, "rules", "long.md"),
    `---\nkind: rule\n---\n\n${"x".repeat(40_000)}\n`,
    "utf8",
  );

  for (const args of [["compile", target], ["compile", "--check", target]]) {
    const captured = capture();
    assert.equal(run(args, captured.streams), 0);
    const report = captured.out.join("\n");
    assert.match(report, /^note: AGENTS\.md is \d+ bytes\./m);
    assert.doesNotMatch(report, /warning:/);
  }
});

// The two lines meet for every project between Antigravity's budget and Codex's recommended
// setting, so the note must not deny what the warning after it asks for.
test("the Codex note comes before the Antigravity warning and does not contradict it", () => {
  const target = sampleTarget();
  writeFileSync(
    join(target, AUTHORING_AREA, "rules", "long.md"),
    `---\nkind: rule\n---\n\n${"x".repeat(70_000)}\n`,
    "utf8",
  );

  const captured = capture();
  assert.equal(run(["compile", target], captured.streams), 0);
  const [note, warning, ...rest] = captured.out.filter((line) => /^(note|warning): /.test(line));

  assert.deepEqual(rest, []);
  assert.match(note ?? "", /^note: .*Codex needs no shorter rules/);
  assert.doesNotMatch(note ?? "", /needs no shortening/);
  assert.match(warning ?? "", /^warning: .*Antigravity.*Only shorter rules change that/);
});

test("a second compile against an unchanged area writes nothing at all", () => {
  const target = sampleTarget();
  run(["compile", target], capture().streams);

  const before = snapshot(target);

  const captured = capture();
  assert.equal(run(["compile", target], captured.streams), 0);

  assert.match(captured.out.join("\n"), /already up to date/);
  assert.deepEqual(snapshot(target), before);
});

/*
 * AINST-12's third criterion: the Output Writer's guarantees hold for the new artifacts
 * too. They do because nothing about the writer knows a capability kind, but the two
 * shapes a skill introduces are new to it and are worth exercising end to end: an
 * artifact that is a directory holding one file, and an artifact whose fragment reaches
 * several paths at once.
 */

test("a skill and a subagent reach every provider path in one compile", () => {
  const target = sampleTarget();
  run(["compile", target], capture().streams);

  // The two skill copies differ only by the provider blocks each one's readers get
  // (ADR-009): Claude Code's block reaches its own copy and not `.agents/skills/`, and
  // OpenCode's reaches both, since OpenCode reads both copies and lists one.
  const agentsSkill = read(target, ".agents/skills/deploy/SKILL.md");
  const claudeSkill = read(target, ".claude/skills/deploy/SKILL.md");
  assert.match(claudeSkill, /^name: deploy$/m);
  assert.match(claudeSkill, /^disable-model-invocation: true$/m);
  assert.doesNotMatch(agentsSkill, /disable-model-invocation/);
  for (const copy of [agentsSkill, claudeSkill]) {
    assert.match(copy, /^metadata:\n {2}owner: release$/m);
  }
  const body = (file: string) => file.slice(file.indexOf("\n---\n") + 5);
  assert.equal(body(agentsSkill), body(claudeSkill));

  // The subagent's three files differ in shape: Claude Code and Antigravity share one,
  // OpenCode has its own (`docs/PROVIDERS.md`, "Subagents"), and each carries only its
  // own block.
  assert.match(read(target, ".claude/agents/critic.md"), /^tools: Read, Grep, Glob$/m);
  assert.doesNotMatch(read(target, ".agents/agents/critic/agent.md"), /^tools:/m);
  assert.match(read(target, ".opencode/agents/critic.md"), /^mode: subagent$/m);
  assert.match(read(target, ".opencode/agents/critic.md"), /^permission:\n {2}edit: deny$/m);
  assert.doesNotMatch(read(target, ".opencode/agents/critic.md"), /^name:/m);

  // Codex reads no subagent file in a repository, so there is nothing to write for it.
  assert.equal(existsSync(join(target, ".codex")), false);
});

test("removing a skill fragment prunes every copy and leaves no empty directory", () => {
  const target = sampleTarget();
  run(["compile", target], capture().streams);

  // The command of the same name goes too: left alone it would become a skill for Codex
  // and Antigravity in the skill's place (ADR-005, as amended in AINST-26), which is a
  // different test, and it carries no description to be one.
  rmSync(join(target, AUTHORING_AREA, "skills", "deploy.md"));
  rmSync(join(target, AUTHORING_AREA, "commands", "deploy.md"));

  const captured = capture();
  assert.equal(run(["compile", target], captured.streams), 0);

  const report = captured.out.join("\n");
  assert.match(report, /pruned\s+\.agents\/skills\/deploy\/SKILL\.md/);
  assert.match(report, /pruned\s+\.claude\/skills\/deploy\/SKILL\.md/);

  // A skill is a directory holding one file, so pruning the file has to take the
  // directory with it. Git tracks no empty directory, so nothing else would ever
  // report one left behind.
  assert.equal(existsSync(join(target, ".claude", "skills")), false);
  assert.equal(existsSync(join(target, ".agents", "skills")), false);
  // And it stops there: `.claude/` still holds the rules the same run left alone.
  assert.ok(existsSync(join(target, ".claude", "rules", "git.md")));
  assert.ok(existsSync(join(target, ".agents", "agents", "critic", "agent.md")));
});

test("the compile report names the directories a prune emptied", () => {
  const target = sampleTarget();
  run(["compile", target], capture().streams);

  rmSync(join(target, AUTHORING_AREA, "skills", "deploy.md"));
  rmSync(join(target, AUTHORING_AREA, "commands", "deploy.md"));

  const captured = capture();
  run(["compile", target], captured.streams);
  const report = captured.out.join("\n");

  // A `--check` ahead of this names only the file, so the compile is where a reader
  // finds out a directory went with it (`src/output-writer.ts`).
  assert.match(report, /removed\s+\.claude\/skills\/deploy\//);
  assert.match(report, /removed\s+\.claude\/skills\//);
});

test("removing a fragment removes its rules file on the next compile", () => {
  const target = sampleTarget();
  run(["compile", target], capture().streams);

  rmSync(join(target, AUTHORING_AREA, "rules", "git.md"));

  const captured = capture();
  assert.equal(run(["compile", target], captured.streams), 0);

  assert.equal(existsSync(join(target, ".claude", "rules", "git.md")), false);
  assert.doesNotMatch(read(target, "AGENTS.md"), /# Git conventions/);
  assert.match(captured.out.join("\n"), /pruned\s+\.claude\/rules\/git\.md/);
});

test("a target with no authoring area is refused, naming init as the next step", () => {
  const target = join(scratch, "not-onboarded");
  mkdirSync(target, { recursive: true });
  const captured = capture();

  assert.equal(run(["compile", target], captured.streams), 1);
  assert.equal(captured.out.length, 0);
  assert.match(captured.err.join("\n"), /does not exist/);
  assert.match(captured.err.join("\n"), new RegExp(AUTHORING_AREA));
  // Compile never onboards on its own (ADR-008), so the message has to say what does.
  assert.match(captured.err.join("\n"), /agent-instructions init/);
  assert.deepEqual(filesIn(target), []);
});

test("a malformed fragment refuses the run and leaves the target untouched", () => {
  const target = copyFixtureTarget(
    scratch,
    "malformed-area",
    `malformed-${(nextTarget += 1)}`,
  );
  const before = filesIn(target);

  const captured = capture();

  assert.equal(run(["compile", target], captured.streams), 1);
  assert.match(captured.err.join("\n"), /could not be loaded/);
  assert.deepEqual(filesIn(target), before);
});

test("an output path this tool does not own is refused, naming it", () => {
  const target = sampleTarget();
  writeFileSync(join(target, "AGENTS.md"), "hand-written\n");

  const captured = capture();

  assert.equal(run(["compile", target], captured.streams), 1);
  assert.match(captured.err.join("\n"), /AGENTS\.md/);
  assert.equal(read(target, "AGENTS.md"), "hand-written\n");
});

test("a corrupt manifest is refused as a manifest problem, not as an exception", () => {
  const target = sampleTarget();
  writeFileSync(
    join(target, ...MANIFEST_PATH.split("/")),
    JSON.stringify({ version: 99, generated: [] }),
  );

  const captured = capture();

  assert.equal(run(["compile", target], captured.streams), 1);
  assert.match(captured.err.join("\n"), new RegExp(MANIFEST_PATH));
  assert.equal(existsSync(join(target, "AGENTS.md")), false);
});

test("a directory where an output file belongs is refused, naming the path", () => {
  const target = sampleTarget();
  run(["compile", target], capture().streams);
  // A run owns AGENTS.md by now, so the manifest lists a path this replaces with a
  // directory: neither writable nor removable, and the refusal has to reach the exit
  // code rather than escape as an exception.
  rmSync(join(target, "AGENTS.md"));
  mkdirSync(join(target, "AGENTS.md"));

  const captured = capture();

  assert.equal(run(["compile", target], captured.streams), 1);
  assert.match(captured.err.join("\n"), /AGENTS\.md/);
  assert.match(captured.err.join("\n"), /are not files/);
});

test("a target path that is a file is refused with the path and the reason named", () => {
  const target = join(scratch, "a-file-not-a-repository");
  writeFileSync(target, "not a repository\n");

  const captured = capture();

  assert.equal(run(["compile", target], captured.streams), 1);
  assert.equal(captured.out.length, 0);
  assert.match(captured.err.join("\n"), /ENOTDIR/);
  assert.match(captured.err.join("\n"), new RegExp(target));
});

test("compile without a path is a usage error rather than a compile of the cwd", () => {
  const captured = capture();

  assert.equal(run(["compile"], captured.streams), 1);
  assert.match(captured.err.join("\n"), /needs the path/);
  assert.ok(captured.err.includes(USAGE));
});

test("an empty path is a usage error, never a compile of the current directory", () => {
  const captured = capture();

  assert.equal(run(["compile", ""], captured.streams), 1);
  assert.equal(captured.out.length, 0);
  assert.match(captured.err.join("\n"), /needs the path/);
});

test("a target that does not exist is named as such, not as a missing area", () => {
  const captured = capture();

  assert.equal(run(["compile", join(scratch, "nowhere")], captured.streams), 1);
  assert.match(captured.err.join("\n"), /is not a directory/);
  assert.doesNotMatch(captured.err.join("\n"), /Create/);
});

test("compile with more than one path is a usage error", () => {
  const captured = capture();

  assert.equal(run(["compile", "one", "two"], captured.streams), 1);
  assert.match(captured.err.join("\n"), /takes one path/);
});

test("an unknown command is reported by name", () => {
  const captured = capture();

  assert.equal(run(["nonsense"], captured.streams), 1);
  assert.match(captured.err.join("\n"), /Unknown command: nonsense/);
});

/**
 * NFR-5: compiling is fast enough to run interactively right after an edit.
 *
 * A sanity threshold, not a benchmark. It is generous on purpose, because a tight
 * ceiling would make the suite fail on a loaded machine rather than on a real
 * regression; what it actually catches is an accidental quadratic, which at this size
 * would blow past a second rather than miss it by a little. The fragment count is the
 * upper end of what a real authoring area holds.
 */
test("compiling a few dozen fragments stays well inside interactive time", () => {
  const target = join(scratch, "many-fragments");
  const area = join(target, AUTHORING_AREA, "rules");
  mkdirSync(area, { recursive: true });

  const fragmentCount = 60;
  for (let index = 0; index < fragmentCount; index += 1) {
    const name = `rule-${String(index).padStart(3, "0")}`;
    writeFileSync(
      join(area, `${name}.md`),
      `---\nkind: rule\ncore: ${index % 10 === 0}\ntags: [generated]\n---\n\n` +
        `# ${name}\n\n${`Body line for ${name}.\n`.repeat(20)}`,
    );
  }

  const started = process.hrtime.bigint();
  const captured = capture();
  assert.equal(run(["compile", target], captured.streams), 0);
  const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;

  assert.equal(
    filesIn(target).filter((path) => path.startsWith(".claude/rules/")).length,
    fragmentCount - 6,
  );
  assert.ok(
    elapsedMs < 1000,
    `compiling ${fragmentCount} fragments took ${elapsedMs.toFixed(0)}ms`,
  );
});

/*
 * The `init` command, and the pair of commands as a whole: onboarding a repository that
 * predates this tool and then compiling it is the sequence ADR-008 designed, and the
 * only place the write-side guard is deliberately narrowed rather than enforced.
 */

/** A fresh copy of `legacy-repo`: hand-written files, no authoring area. */
function legacyTarget(): string {
  return copyFixtureTarget(scratch, "legacy-repo", `legacy-${(nextTarget += 1)}`);
}

test("init reports each fragment, the manifest, and the compile that follows", () => {
  const target = legacyTarget();
  const captured = capture();

  assert.equal(run(["init", target], captured.streams), 0);
  assert.deepEqual(captured.err, []);

  const printed = captured.out.join("\n");
  assert.match(printed, new RegExp(`${AUTHORING_AREA}/rules/core\\.md`));
  assert.match(printed, new RegExp(`${AUTHORING_AREA}/rules/git\\.md`));
  assert.match(printed, new RegExp(MANIFEST_PATH.replaceAll(".", "\\.")));
  // The default rule is named, and left out of the count of what was migrated.
  assert.match(printed, /3 fragment\(s\) from 3 existing file\(s\)/);
  assert.match(printed, /Added \.agent-instructions\/rules\/agent-instructions\.md, the default rule/);
  assert.match(printed, /agent-instructions compile/);
});

/*
 * The default rule (ADR-012) reaching every provider: Claude Code through `CLAUDE.md`,
 * since the rule is core, Codex and OpenCode through `AGENTS.md`, and Antigravity through
 * its own rules directory as well as `AGENTS.md`.
 */

function bareTarget(): string {
  const target = join(scratch, `bare-${(nextTarget += 1)}`);
  mkdirSync(target, { recursive: true });
  return target;
}

test("init then compile gives a bare repository's default rule to every provider", () => {
  const target = bareTarget();
  const captured = capture();

  assert.equal(run(["init", target], captured.streams), 0);
  assert.equal(run(["compile", target], captured.streams), 0);
  assert.deepEqual(captured.err, []);

  assert.equal(read(target, "CLAUDE.md"), DEFAULT_RULE_BODY);
  assert.equal(read(target, "AGENTS.md"), DEFAULT_RULE_BODY);
  assert.equal(
    read(target, `.agents/rules/${DEFAULT_RULE_NAME}.md`),
    `---\ntrigger: always_on\n---\n${DEFAULT_RULE_BODY}`,
  );
  // Core, so Claude Code has it in its entry file and in no rules file of its own.
  assert.equal(existsSync(join(target, ".claude", "rules", `${DEFAULT_RULE_NAME}.md`)), false);

  const check = capture();
  assert.equal(run(["compile", "--check", target], check.streams), 0);
});

test("init says so when the repository's own rule took the default rule's name", () => {
  const target = legacyTarget();
  writeFileSync(
    join(target, ".claude", "rules", `${DEFAULT_RULE_NAME}.md`),
    "Our own wording.\n",
    "utf8",
  );
  const captured = capture();

  assert.equal(run(["init", target], captured.streams), 0);
  const printed = captured.out.join("\n");
  // Named by the fragment that won, which is the one to compare with the default.
  assert.match(
    printed,
    /\.agent-instructions\/rules\/agent-instructions\.md takes the default rule's name/,
  );
  assert.match(printed, /was migrated as written and the default was not added/);
  assert.doesNotMatch(printed, /Added /);
});

// ADR-008, as amended in AINST-26: a project is complete after onboarding, so its
// skills come along, and compiling straight after init hands them to every provider.
test("init migrates a hand-written skill, and the first compile gives it to every provider", () => {
  const target = legacyTarget();
  mkdirSync(join(target, ".claude", "skills", "deploy"), { recursive: true });
  writeFileSync(
    join(target, ".claude", "skills", "deploy", "SKILL.md"),
    "---\nname: deploy\ndescription: Hand-written.\nallowed-tools: Read\n---\nBody.\n",
    "utf8",
  );

  const captured = capture();
  assert.equal(run(["init", target], captured.streams), 0);
  assert.match(captured.out.join("\n"), new RegExp(`${AUTHORING_AREA}/skills/deploy\\.md`));

  assert.equal(run(["compile", target], captured.streams), 0);
  assert.deepEqual(captured.err, []);
  // Claude Code's copy says what the original said, field for field.
  assert.equal(
    read(target, ".claude/skills/deploy/SKILL.md"),
    "---\nname: deploy\ndescription: Hand-written.\nallowed-tools: Read\n---\nBody.\n",
  );
  // And the providers that read `.agents/skills/` now have it too, without the field
  // that only Claude Code reads.
  assert.equal(
    read(target, ".agents/skills/deploy/SKILL.md"),
    "---\nname: deploy\ndescription: Hand-written.\n---\nBody.\n",
  );
  const check = capture();
  assert.equal(run(["compile", "--check", target], check.streams), 0);
});

test("compiling straight after init writes back what the originals said", () => {
  const target = legacyTarget();
  const entryBefore = read(target, "CLAUDE.md");
  const ruleBefore = read(target, ".claude/rules/git.md");
  const captured = capture();

  assert.equal(run(["init", target], captured.streams), 0);
  // The guard would refuse every one of these paths without the manifest init seeds.
  assert.equal(run(["compile", target], captured.streams), 0);
  assert.deepEqual(captured.err, []);

  // The original entry file comes back whole, after the default rule, which is core and
  // sorts first (ADR-012). That paragraph is the one change the compile makes to it.
  assert.equal(read(target, "CLAUDE.md"), `${DEFAULT_RULE_BODY}\n${entryBefore}`);
  assert.equal(read(target, ".claude/rules/git.md"), ruleBefore);
  // AGENTS.md did not exist before, and now carries every rule, core first.
  const agents = read(target, "AGENTS.md");
  assert.ok(agents.startsWith(`${DEFAULT_RULE_BODY}\n${entryBefore}`));
  assert.ok(agents.includes(ruleBefore));
});

test("a rules file added by hand after onboarding is still refused", () => {
  const target = legacyTarget();
  const captured = capture();
  assert.equal(run(["init", target], captured.streams), 0);
  assert.equal(run(["compile", target], captured.streams), 0);

  // Not migrated, so not in the manifest, so not this tool's to overwrite. A fragment
  // of the same name is what makes the compile want that path at all.
  writeFileSync(join(target, ".claude", "rules", "later.md"), "hand-written\n");
  writeFileSync(
    join(target, AUTHORING_AREA, "rules", "later.md"),
    "---\nkind: rule\n---\n\n# Later\n\nCompiled.\n",
  );

  const second = capture();
  assert.equal(run(["compile", target], second.streams), 1);
  assert.match(second.err.join("\n"), /later\.md/);
  assert.equal(read(target, ".claude/rules/later.md"), "hand-written\n");
});

test("init refuses a repository with a second entry file, writing nothing", () => {
  const target = legacyTarget();
  writeFileSync(join(target, "GEMINI.md"), "# Gemini\n\nHand-written.\n");
  const before = filesIn(target);
  const captured = capture();

  assert.equal(run(["init", target], captured.streams), 1);
  assert.equal(captured.out.length, 0);
  assert.match(captured.err.join("\n"), /GEMINI\.md/);
  assert.deepEqual(filesIn(target), before);
});

test("init against an already onboarded repository refuses", () => {
  const target = legacyTarget();
  assert.equal(run(["init", target], capture().streams), 0);
  const before = filesIn(target);

  const captured = capture();
  assert.equal(run(["init", target], captured.streams), 1);
  assert.match(captured.err.join("\n"), new RegExp(AUTHORING_AREA));
  assert.deepEqual(filesIn(target), before);
});

test("init without a path is a usage error naming init, not compile", () => {
  const captured = capture();

  assert.equal(run(["init"], captured.streams), 1);
  assert.match(captured.err.join("\n"), /^init needs the path/m);
  assert.ok(captured.err.includes(USAGE));
});

test("a target path that is a file is refused by init as well", () => {
  const target = join(scratch, "a-file");
  writeFileSync(target, "not a repository\n");
  const captured = capture();

  assert.equal(run(["init", target], captured.streams), 1);
  assert.match(captured.err.join("\n"), /is not a directory/);
});

test("init on a path that does not exist refuses instead of creating it", () => {
  const target = join(scratch, "never-existed", "deeper");
  const captured = capture();

  assert.equal(run(["init", target], captured.streams), 1);
  assert.match(captured.err.join("\n"), /is not a directory/);
  assert.equal(existsSync(join(scratch, "never-existed")), false);
});

test("init names an empty source, since the first compile removes it", () => {
  const target = legacyTarget();
  writeFileSync(join(target, ".claude", "rules", "git.md"), "\n");
  const captured = capture();

  assert.equal(run(["init", target], captured.streams), 0);
  assert.match(captured.out.join("\n"), /held nothing.*git\.md/);

  assert.equal(run(["compile", target], captured.streams), 0);
  assert.equal(existsSync(join(target, ".claude", "rules", "git.md")), false);
});

test("an empty CLAUDE.md is reported as regenerated, not as removed", () => {
  const target = legacyTarget();
  writeFileSync(join(target, "CLAUDE.md"), "  \n");
  const captured = capture();

  assert.equal(run(["init", target], captured.streams), 0);
  const report = captured.out.join("\n");
  assert.match(report, /CLAUDE\.md held nothing/);
  assert.match(report, /holding the default rule alone/);
  // Compile produces the entry file on every run, so it is rewritten rather than pruned.
  assert.doesNotMatch(report, /removes them: CLAUDE\.md/);

  assert.equal(run(["compile", target], captured.streams), 0);
  assert.ok(existsSync(join(target, "CLAUDE.md")));
  // The default rule is core, so it is all the entry file holds (ADR-012).
  assert.equal(read(target, "CLAUDE.md"), DEFAULT_RULE_BODY);
});

test("init names a @path import, since it is inert in AGENTS.md", () => {
  const target = legacyTarget();
  writeFileSync(join(target, "CLAUDE.md"), "@docs/conventions.md\n\n# Project\n\nText.\n");
  const captured = capture();

  assert.equal(run(["init", target], captured.streams), 0);
  const report = captured.out.join("\n");
  assert.match(report, /@path imports/);
  assert.match(report, /@docs\/conventions\.md/);
});

/*
 * `compile --check` (AINST-8, ADR-004). It shares the whole pipeline with the compile
 * it predicts and parts from it only at the write, so what the two tests below really
 * pin is the reporting and, above all, that nothing reaches the target.
 */

// AC 1.
test("--check against an already compiled target exits 0 and writes nothing", () => {
  const target = sampleTarget();
  run(["compile", target], capture().streams);
  const before = snapshot(target);

  const captured = capture();
  assert.equal(run(["compile", "--check", target], captured.streams), 0);

  assert.match(captured.out.join("\n"), /would change nothing/);
  assert.deepEqual(captured.err, []);
  assert.deepEqual(snapshot(target), before);
});

// AC 2, and AC 3 with it: the target is unchanged even though there is drift to report.
test("--check on an edited authoring area exits 1, names the files and diffs them", () => {
  const target = sampleTarget();
  run(["compile", target], capture().streams);
  const fragment = join(target, AUTHORING_AREA, "rules", "git.md");
  writeFileSync(
    fragment,
    readFileSync(fragment, "utf8").replace("# Git conventions", "# Git, revised"),
  );
  const before = snapshot(target);

  const captured = capture();
  assert.equal(run(["compile", "--check", target], captured.streams), 1);

  const report = captured.out.join("\n");
  assert.match(report, /would write\s+AGENTS\.md/);
  assert.match(report, /would write\s+\.claude\/rules\/git\.md/);
  // Antigravity's copy of the same rule changes with it (ADR-011).
  assert.match(report, /would write\s+\.agents\/rules\/git\.md/);
  assert.match(report, /^-# Git conventions$/m);
  assert.match(report, /^\+# Git, revised$/m);
  assert.match(report, /is out of date: 3 file\(s\) would change/);
  assert.deepEqual(snapshot(target), before, "--check touched the target");
});

// The manifest alone is enough to be out of date: it is what the next compile reads to
// decide what it owns, so a stale one is a compile waiting to refuse its own output.
test("--check reports the manifest when it is the only thing that would change", () => {
  const target = sampleTarget();
  run(["compile", target], capture().streams);
  const manifestPath = join(target, ...MANIFEST_PATH.split("/"));
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  writeFileSync(manifestPath, JSON.stringify(manifest));

  const captured = capture();
  assert.equal(run(["compile", "--check", target], captured.streams), 1);
  assert.match(captured.out.join("\n"), new RegExp(`would write\\s+${MANIFEST_PATH}`));
});

// The case ADR-007 leaves to `--check` on purpose: the manifest carries no hashes, so
// this is the only thing that notices a generated file somebody edited by hand.
test("--check notices a generated file that was edited by hand", () => {
  const target = sampleTarget();
  run(["compile", target], capture().streams);
  writeFileSync(join(target, ".claude", "rules", "git.md"), "hand-edited\n");
  const before = snapshot(target);

  const captured = capture();
  assert.equal(run(["compile", "--check", target], captured.streams), 1);
  assert.match(captured.out.join("\n"), /^-hand-edited$/m);
  assert.deepEqual(snapshot(target), before);
});

test("--check reports a fragment's removal as a prune, without writing it", () => {
  const target = sampleTarget();
  run(["compile", target], capture().streams);
  rmSync(join(target, AUTHORING_AREA, "rules", "git.md"));
  const before = snapshot(target);

  const captured = capture();
  assert.equal(run(["compile", "--check", target], captured.streams), 1);
  assert.match(captured.out.join("\n"), /would prune\s+\.claude\/rules\/git\.md/);
  assert.deepEqual(snapshot(target), before);
});

test("--check on a target that was never compiled reports every file and writes none", () => {
  const target = sampleTarget();
  const before = filesIn(target);

  const captured = capture();
  assert.equal(run(["compile", "--check", target], captured.streams), 1);

  const report = captured.out.join("\n");
  for (const path of ["AGENTS.md", "CLAUDE.md", ".claude/rules/git.md"]) {
    assert.match(report, new RegExp(`would write\\s+${path.replace(/[./]/g, "\\$&")}`));
  }
  // A file that is not there is diffed against nothing, the way every diff tool shows it.
  assert.match(report, /^--- \/dev\/null$/m);
  assert.deepEqual(filesIn(target), before);
});

/*
 * The case that used to take the command down. An area with no `core: true` fragment
 * compiles `CLAUDE.md` to the empty string, and an empty file that is not on disk yet is
 * a planned write whose two sides are both empty, which `node:util`'s `diff` throws on.
 * The `empty-area` fixture is the shortest way to reach it: every output file it produces
 * is empty. Run end to end rather than in `src/check.test.ts` alone, because the crash
 * arrived at the user as a bare stack-trace message with no report at all.
 */
test("--check handles an area whose output files are all empty", () => {
  const target = copyFixtureTarget(scratch, "empty-area", `empty-${(nextTarget += 1)}`);
  const before = filesIn(target);

  const captured = capture();
  assert.equal(run(["compile", "--check", target], captured.streams), 1);

  assert.deepEqual(captured.err, []);
  const report = captured.out.join("\n");
  assert.match(report, /would write\s+CLAUDE\.md/);
  assert.match(report, /would write\s+AGENTS\.md/);
  // Two empty sides have nothing to show, the way `diff -u` shows nothing for them.
  assert.doesNotMatch(report, /^@@/m);
  assert.deepEqual(filesIn(target), before);
});

test("--check on a compiled area of empty output files reports it as up to date", () => {
  const target = copyFixtureTarget(scratch, "empty-area", `empty-${(nextTarget += 1)}`);
  run(["compile", target], capture().streams);

  const captured = capture();
  assert.equal(run(["compile", "--check", target], captured.streams), 0);
  assert.match(captured.out.join("\n"), /would change nothing/);
});

test("--check refuses a target with no authoring area exactly as compile does", () => {
  const target = join(scratch, "not-onboarded-check");
  mkdirSync(target, { recursive: true });
  const captured = capture();

  assert.equal(run(["compile", "--check", target], captured.streams), 1);
  assert.equal(captured.out.length, 0);
  assert.match(captured.err.join("\n"), /agent-instructions init/);
  assert.deepEqual(filesIn(target), []);
});

// Silently ignoring it would read as a dry run that had passed.
test("init rejects --check rather than ignoring it", () => {
  const target = legacyTarget();
  const captured = capture();

  assert.equal(run(["init", "--check", target], captured.streams), 1);
  assert.match(captured.err.join("\n"), /init takes no --check/);
  assert.ok(captured.err.includes(USAGE));
  assert.equal(existsSync(join(target, AUTHORING_AREA)), false);
});

/*
 * The machine-level mode (ADR-003, FR-9). The whole sequence a first run on a real
 * machine goes through, end to end through the CLI: `init --machine`, then `compile
 * --machine`, then `--check`.
 *
 * Every case builds its own home directory under `.tmp/` and hands the CLI an
 * environment holding that home and nothing of the shell's, so every provider directory
 * resolves inside it and no test can reach the machine's real ones. The source is a
 * directory beside the home, as the machine source is a repository of its own.
 */

/** The six variables that move what a machine-level run writes, for a scratch home. */
const DIRECTORY_VARIABLES = {
  AGENT_INSTRUCTIONS_CLAUDE_DIR: ".claude",
  AGENT_INSTRUCTIONS_CODEX_DIR: ".codex",
  AGENT_INSTRUCTIONS_ANTIGRAVITY_DIR: ".gemini",
  AGENT_INSTRUCTIONS_OPENCODE_DIR: ".config/opencode",
  AGENT_INSTRUCTIONS_AGENTS_DIR: ".agents",
  AGENT_INSTRUCTIONS_STATE_DIR: ".local/state/agent-instructions",
};

/** Every directory variable pointed into `scratchHome`, the way a PO review runs a worktree. */
function scratchDirectories(scratchHome: string): Record<string, string> {
  return Object.fromEntries(
    Object.entries(DIRECTORY_VARIABLES).map(([name, path]) => [
      name,
      join(scratchHome, ...path.split("/")),
    ]),
  );
}

/**
 * A hand-written Claude Code directory that predates this tool, with a home directory
 * around it, both of the other providers' global files already present, and an empty
 * machine source beside the home, configured as the main checkout.
 *
 * This is the shape the first real run meets: every destination exists, none of them is
 * in any manifest, and the write-side guard refuses exactly that until `init` has
 * claimed them (ADR-007, as amended).
 */
function legacyMachine(gemini: string): {
  base: string;
  home: string;
  root: string;
  env: Record<string, string>;
} {
  const base = join(scratch, `machine-${(nextTarget += 1)}`);
  const home = join(base, "home");
  const root = join(base, "source");
  const claude = join(home, ".claude");
  mkdirSync(join(claude, "rules"), { recursive: true });
  mkdirSync(root, { recursive: true });
  writeFileSync(join(claude, "CLAUDE.md"), "# Global\n\nEvery session.\n", "utf8");
  writeFileSync(join(claude, "rules", "git.md"), "# Git\n\nNo fast forward.\n", "utf8");
  mkdirSync(join(home, ".config", "opencode"), { recursive: true });
  writeFileSync(join(home, ".config", "opencode", "AGENTS.md"), "\n", "utf8");
  mkdirSync(join(home, ".gemini"), { recursive: true });
  writeFileSync(join(home, ".gemini", "GEMINI.md"), gemini, "utf8");
  // Codex's global file, holding a single newline: the
  // shape `init --machine` claims rather than refuses.
  mkdirSync(join(home, ".codex"), { recursive: true });
  writeFileSync(join(home, ".codex", "AGENTS.md"), "\n", "utf8");
  return { base, home, root, env: { HOME: home, AGENT_INSTRUCTIONS_MACHINE_ROOT: root } };
}

test("init --machine then compile --machine fills each CLI's own global file", () => {
  const { home, root, env } = legacyMachine("");
  const captured = capture();

  assert.equal(run(["init", "--machine", root], captured.streams, env), 0);
  assert.deepEqual(captured.err, []);
  // The empty global files of the other providers are claimed, or the compile below
  // would refuse them: this is the "first run does not refuse" case.
  assert.match(captured.out.join("\n"), /other provider file\(s\) already existed holding nothing/);
  // The next step it names has to carry the flag, or it would onboard as a repository.
  assert.match(captured.out.join("\n"), /agent-instructions compile --machine/);
  // The default rule describes a repository, so a machine target is told nothing of it,
  // neither that it was added nor that something took its name (ADR-012).
  assert.doesNotMatch(captured.out.join("\n"), /default rule/);

  assert.equal(run(["compile", "--machine", root], captured.streams, env), 0);
  assert.deepEqual(captured.err, []);

  // What the originals said reaches all four providers, each from its own file.
  for (const path of [
    ".claude/CLAUDE.md",
    ".config/opencode/AGENTS.md",
    ".gemini/GEMINI.md",
    ".codex/AGENTS.md",
  ]) {
    assert.match(read(home, path), /Every session\./, path);
  }
  assert.match(read(home, ".claude/rules/git.md"), /No fast forward\./);
  assert.match(read(home, ".gemini/GEMINI.md"), /No fast forward\./);
  // Claude Code's entry file holds only the core rule, the same split as a repository.
  assert.doesNotMatch(read(home, ".claude/CLAUDE.md"), /No fast forward\./);
  // Codex gets every rule too, from `~/.codex/AGENTS.md` (ADR-003, as amended in AINST-25).
  assert.match(read(home, ".codex/AGENTS.md"), /No fast forward\./);
  // Nothing is generated inside the source: it holds the fragments and nothing else.
  assert.ok(
    filesIn(root).every((path) => path.startsWith(`${AUTHORING_AREA}/`)),
    filesIn(root).join(", "),
  );
});

// AC: "No project repository is touched when the machine-level mode runs." Two halves,
// because a snapshot of the repository alone cannot see the mistake worth catching: a
// mapping that resolved one directory too far would land beside the home rather than
// inside the repository, and the snapshot would stay green while files appeared there.
test("a machine compile touches nothing outside the home it was pointed at", () => {
  const { base, home, root, env } = legacyMachine("");
  const neighbour = copyFixtureTarget(base, "legacy-repo", "some-repo");
  const captured = capture();

  assert.equal(run(["init", neighbour], captured.streams, env), 0);
  assert.equal(run(["compile", neighbour], captured.streams, env), 0);
  const before = snapshot(neighbour);

  assert.equal(run(["init", "--machine", root], captured.streams, env), 0);
  assert.equal(run(["compile", "--machine", root], captured.streams, env), 0);
  assert.deepEqual(captured.err, []);

  assert.deepEqual(snapshot(neighbour), before);
  // Where an off-by-one in the mapping would actually put them.
  assert.equal(existsSync(join(base, ".gemini")), false);
  assert.equal(existsSync(join(base, ".config")), false);
  // And where they belong.
  assert.ok(existsSync(join(home, ".gemini", "GEMINI.md")));
  assert.ok(existsSync(join(home, ".config", "opencode", "AGENTS.md")));
});

test("a second machine compile changes nothing, and --check says so", () => {
  const { home, root, env } = legacyMachine("");
  const captured = capture();

  assert.equal(run(["init", "--machine", root], captured.streams, env), 0);
  assert.equal(run(["compile", "--machine", root], captured.streams, env), 0);
  const before = snapshot(home);

  assert.equal(run(["compile", "--machine", root], captured.streams, env), 0);
  assert.equal(run(["compile", "--machine", "--check", root], captured.streams, env), 0);

  assert.deepEqual(snapshot(home), before);
});

test("--check on an edited machine area exits 1 and names each file where it is", () => {
  const { home, root, env } = legacyMachine("");
  const captured = capture();

  assert.equal(run(["init", "--machine", root], captured.streams, env), 0);
  assert.equal(run(["compile", "--machine", root], captured.streams, env), 0);
  writeFileSync(
    join(root, AUTHORING_AREA, "rules", "git.md"),
    "---\nkind: rule\ncore: false\n---\n\n# Git\n\nRebase first.\n",
    "utf8",
  );
  const before = snapshot(home);
  const check = capture();

  assert.equal(run(["compile", "--machine", "--check", root], check.streams, env), 1);

  const printed = check.out.join("\n");
  assert.ok(printed.includes(join(home, ".gemini", "GEMINI.md")), printed);
  assert.match(printed, /Rebase first\./);
  assert.match(printed, /Run: agent-instructions compile --machine/);
  // ADR-004's whole point: the report is produced by reading only.
  assert.deepEqual(snapshot(home), before);
});

test("init --machine refuses a global file that holds content, writing nothing", () => {
  const { home, root, env } = legacyMachine("# Kept by hand\n");
  const captured = capture();

  assert.equal(run(["init", "--machine", root], captured.streams, env), 1);
  const printed = captured.err.join("\n");
  // Resolved, so the reader can go to the file, and the reason said out loud, so a
  // symlink or a directory there is not described as content to fold into a fragment.
  assert.ok(printed.includes(join(home, ".gemini", "GEMINI.md")), printed);
  assert.match(printed, /hold\(s\) content/);
  assert.equal(existsSync(join(root, AUTHORING_AREA)), false);
  assert.equal(read(home, ".gemini/GEMINI.md"), "# Kept by hand\n");
});

test("a symlink at a global destination is refused as one, not as content", () => {
  const { home, root, env } = legacyMachine("");
  rmSync(join(home, ".gemini", "GEMINI.md"));
  writeFileSync(join(home, "elsewhere.md"), "# Elsewhere\n", "utf8");
  symlinkSync(join(home, "elsewhere.md"), join(home, ".gemini", "GEMINI.md"));
  const captured = capture();

  assert.equal(run(["init", "--machine", root], captured.streams, env), 1);
  assert.match(captured.err.join("\n"), /is a symlink/);
  assert.doesNotMatch(captured.err.join("\n"), /hold\(s\) content/);
  assert.equal(existsSync(join(root, AUTHORING_AREA)), false);
});

// Every editor shows a file holding only a byte order mark as empty, so refusing it as
// content would send somebody looking for text that is not there.
test("a global destination holding only a byte order mark counts as empty", () => {
  const { root, env } = legacyMachine("﻿");
  const captured = capture();

  assert.equal(run(["init", "--machine", root], captured.streams, env), 0);
  assert.match(captured.out.join("\n"), /already existed holding nothing/);
  assert.ok(existsSync(join(root, AUTHORING_AREA)));
});

test("init --machine reports the claimed destinations by where they are", () => {
  const { home, root, env } = legacyMachine("");
  const captured = capture();

  assert.equal(run(["init", "--machine", root], captured.streams, env), 0);
  const printed = captured.out.join("\n");
  assert.ok(printed.includes(join(home, ".gemini", "GEMINI.md")), printed);
  assert.ok(
    printed.includes(join(home, ".config", "opencode", "AGENTS.md")),
    printed,
  );
});

// AC 5 of AINST-57 in full: a Claude Code directory with a skill carrying a resource
// file, a command and an agent is onboarded, and the first compile replaces each original
// in place and gives every other provider its copy, refusing none of them.
test("init --machine migrates skills, commands and agents, and the first compile claims them", () => {
  const { home, root, env } = legacyMachine("");
  const claude = join(home, ".claude");
  mkdirSync(join(claude, "skills", "deploy", "scripts"), { recursive: true });
  writeFileSync(
    join(claude, "skills", "deploy", "SKILL.md"),
    "---\nname: deploy\ndescription: Deploys the app. Use when asked to ship.\n---\n\nShip it.\n",
    "utf8",
  );
  writeFileSync(join(claude, "skills", "deploy", "scripts", "run.sh"), "#!/bin/sh\necho run\n");
  mkdirSync(join(claude, "commands"), { recursive: true });
  writeFileSync(
    join(claude, "commands", "release.md"),
    "---\ndescription: Cuts a release.\n---\n\nCut it.\n",
    "utf8",
  );
  mkdirSync(join(claude, "agents"), { recursive: true });
  writeFileSync(
    join(claude, "agents", "critic.md"),
    "---\nname: critic\ndescription: Reviews a change.\n---\n\nReview it.\n",
    "utf8",
  );
  const onboarding = capture();

  assert.equal(run(["init", "--machine", root], onboarding.streams, env), 0);
  for (const fragment of ["skills/deploy.md", "commands/release.md", "subagents/critic.md"]) {
    assert.ok(existsSync(join(root, AUTHORING_AREA, ...fragment.split("/"))), fragment);
  }
  assert.ok(existsSync(join(root, AUTHORING_AREA, "skills", "deploy", "scripts", "run.sh")));

  const compiled = capture();
  assert.equal(run(["compile", "--machine", root], compiled.streams, env), 0);
  assert.deepEqual(compiled.err, []);
  for (const path of [
    ".claude/skills/deploy/SKILL.md",
    ".claude/skills/deploy/scripts/run.sh",
    ".agents/skills/deploy/scripts/run.sh",
    ".gemini/config/skills/deploy/SKILL.md",
    ".claude/commands/release.md",
    ".config/opencode/commands/release.md",
    ".claude/agents/critic.md",
    ".codex/agents/critic.toml",
  ]) {
    assert.ok(existsSync(join(home, ...path.split("/"))), path);
  }
  assert.match(read(home, ".claude/skills/deploy/SKILL.md"), /Ship it\./);
});

/*
 * AINST-58 at machine level: a script a skill runs by path keeps
 * its executable bit from Claude Code's hand-written skill through `init --machine` into
 * the source, and from there into all three copies, and a copy that loses it is drift.
 */
test("an executable skill script stays executable through init and compile --machine", () => {
  const { home, root, env } = legacyMachine("");
  const skill = join(home, ".claude", "skills", "lint");
  mkdirSync(skill, { recursive: true });
  writeFileSync(
    join(skill, "SKILL.md"),
    "---\nname: lint\ndescription: Checks the sources.\n---\n\nRun run-lint.sh.\n",
    "utf8",
  );
  writeFileSync(join(skill, "run-lint.sh"), "#!/bin/sh\necho lint\n");
  chmodSync(join(skill, "run-lint.sh"), 0o755);

  assert.equal(run(["init", "--machine", root], capture().streams, env), 0);
  assert.ok(isExecutableAt(root, `${AUTHORING_AREA}/skills/lint/run-lint.sh`));

  assert.equal(run(["compile", "--machine", root], capture().streams, env), 0);
  const copies = [
    ".claude/skills/lint/run-lint.sh",
    ".agents/skills/lint/run-lint.sh",
    ".gemini/config/skills/lint/run-lint.sh",
  ];
  for (const copy of copies) assert.ok(isExecutableAt(home, copy), copy);

  chmodSync(join(home, ".gemini", "config", "skills", "lint", "run-lint.sh"), 0o644);
  const check = capture();
  assert.equal(run(["compile", "--check", "--machine", root], check.streams, env), 1);
  const report = check.out.join("\n");
  assert.match(report, /would write\s+\S*\.gemini\/config\/skills\/lint\/run-lint\.sh/);
  assert.match(report, /old mode 100644\nnew mode 100755/);

  assert.equal(run(["compile", "--machine", root], capture().streams, env), 0);
  for (const copy of copies) assert.ok(isExecutableAt(home, copy), copy);
  assert.equal(run(["compile", "--check", "--machine", root], capture().streams, env), 0);
});

/*
 * AC 4 of AINST-57: the machine manifest is per machine, so a pull that replaces the
 * source cannot take the record of this machine's output with it. Before, the manifest
 * travelled inside the source, and a skill removed upstream was never pruned from a
 * machine that pulled the removal.
 */
test("a skill removed upstream is pruned from every copy after the source is replaced", () => {
  const base = join(scratch, `pull-${(nextTarget += 1)}`);
  const home = join(base, "home");
  mkdirSync(home, { recursive: true });
  const root = copyFixtureTarget(base, "sample-repo", "source");
  const env = { HOME: home, AGENT_INSTRUCTIONS_MACHINE_ROOT: root };
  writeFileSync(
    join(root, AUTHORING_AREA, "skills", "probe.md"),
    "---\nkind: skill\ndescription: Probe skill. Use when asked to reverse a string.\n---\n\nReverse it.\n",
    "utf8",
  );
  const copies = [
    ".claude/skills/probe/SKILL.md",
    ".agents/skills/probe/SKILL.md",
    ".gemini/config/skills/probe/SKILL.md",
  ];
  assert.equal(run(["compile", "--machine", root], capture().streams, env), 0);
  for (const copy of copies) assert.ok(existsSync(join(home, ...copy.split("/"))), copy);

  // The pull: the whole checkout is replaced by one in which the skill no longer exists.
  rmSync(root, { recursive: true });
  copyFixtureTarget(base, "sample-repo", "source");
  const captured = capture();
  assert.equal(run(["compile", "--machine", root], captured.streams, env), 0);

  for (const copy of copies) {
    assert.equal(existsSync(join(home, ...copy.split("/"))), false, `${copy} was kept`);
    assert.ok(
      captured.out.includes(`  pruned  ${join(home, ...copy.split("/"))}`),
      captured.out.join("\n"),
    );
  }
});

/*
 * Which roots may write the live directories (FR-27). Only the checkout
 * `AGENT_INSTRUCTIONS_MACHINE_ROOT` names, which has no default; any other root, a
 * worktree above all, runs `--check` against them or compiles into a scratch home.
 */

test("a machine compile with no configured root is refused, saying how to configure it", () => {
  const { home, root } = legacyMachine("");
  const env = { HOME: home };
  const before = snapshot(home);
  const captured = capture();

  assert.equal(run(["init", "--machine", root], captured.streams, env), 1);
  assert.equal(run(["compile", "--machine", root], captured.streams, env), 1);

  const printed = captured.err.join("\n");
  assert.match(printed, /AGENT_INSTRUCTIONS_MACHINE_ROOT is not set/);
  assert.match(printed, /has no default/);
  assert.ok(printed.includes(`export AGENT_INSTRUCTIONS_MACHINE_ROOT="${root}"`), printed);
  for (const variable of Object.keys(DIRECTORY_VARIABLES)) {
    assert.ok(printed.includes(variable), `${variable} is not named`);
  }
  assert.deepEqual(snapshot(home), before);
  assert.equal(existsSync(join(root, AUTHORING_AREA)), false);
});

test("a worktree checks against the live directories and compiles only into a scratch home", () => {
  const { base, home, root, env } = legacyMachine("");
  assert.equal(run(["init", "--machine", root], capture().streams, env), 0);
  assert.equal(run(["compile", "--machine", root], capture().streams, env), 0);
  const worktree = join(base, "worktree");
  cpSync(root, worktree, { recursive: true });
  writeFileSync(
    join(worktree, AUTHORING_AREA, "rules", "git.md"),
    "---\nkind: rule\ncore: false\n---\n\n# Git\n\nRebase first.\n",
    "utf8",
  );
  const live = snapshot(home);

  // What the merge would change on this machine, read against the live directories.
  const check = capture();
  assert.equal(run(["compile", "--machine", "--check", worktree], check.streams, env), 1);
  assert.match(check.out.join("\n"), /Rebase first\./);
  assert.match(check.out.join("\n"), /once the change is merged and compiled there/);
  assert.ok(check.out.join("\n").includes(`compile --machine ${root}`));

  // Writing them from the worktree is refused, naming the checkout that may.
  const refused = capture();
  assert.equal(run(["compile", "--machine", worktree], refused.streams, env), 1);
  assert.match(refused.err.join("\n"), /is not the machine source this machine is configured with/);
  assert.ok(refused.err.join("\n").includes(root));

  // Into a scratch home it compiles, which is how a PO review tries it out.
  const scratchHome = join(base, "scratch-home");
  const tryOut = capture();
  assert.equal(
    run(["compile", "--machine", worktree], tryOut.streams, {
      ...env,
      ...scratchDirectories(scratchHome),
    }),
    0,
  );
  assert.deepEqual(tryOut.err, []);
  assert.match(read(scratchHome, ".gemini/GEMINI.md"), /Rebase first\./);
  assert.ok(existsSync(join(scratchHome, ".local", "state", "agent-instructions", "machine-manifest.json")));
  assert.deepEqual(snapshot(home), live);
});

// A worktree whose every directory points at a scratch home may compile, so a check there
// names the compile to run rather than the main checkout.
test("a check from a worktree aimed at a scratch home names the compile it may run", () => {
  const { base, root, env } = legacyMachine("");
  assert.equal(run(["init", "--machine", root], capture().streams, env), 0);
  const worktree = join(base, "worktree");
  cpSync(root, worktree, { recursive: true });
  const check = capture();

  assert.equal(
    run(["compile", "--machine", "--check", worktree], check.streams, {
      ...env,
      ...scratchDirectories(join(base, "scratch-home")),
    }),
    1,
  );
  assert.ok(
    check.out.join("\n").includes(`Run: agent-instructions compile --machine ${worktree}`),
    check.out.join("\n"),
  );
  assert.doesNotMatch(check.out.join("\n"), /once the change is merged/);
});

// The rule is "no directory a run writes touches a live one", not "each directory is not
// its own default": a variable pointing one provider's output at another's live
// directory is refused as surely as the default.
test("a scratch run with one directory pointed at another live one is refused", () => {
  const { base, home, root, env } = legacyMachine("");
  const worktree = join(base, "worktree");
  mkdirSync(join(worktree, AUTHORING_AREA, "rules"), { recursive: true });
  writeFileSync(
    join(worktree, AUTHORING_AREA, "rules", "core.md"),
    "---\nkind: rule\ncore: true\n---\n\nX.\n",
    "utf8",
  );
  const before = snapshot(home);
  const captured = capture();

  assert.equal(
    run(["compile", "--machine", worktree], captured.streams, {
      ...env,
      ...scratchDirectories(join(base, "scratch-home")),
      AGENT_INSTRUCTIONS_CODEX_DIR: join(home, ".claude"),
    }),
    1,
  );
  assert.ok(captured.err.join("\n").includes(join(home, ".claude")));
  assert.deepEqual(snapshot(home), before);
  assert.ok(root);
});

test("a directory variable holding a relative path is refused", () => {
  const { root, env } = legacyMachine("");
  const captured = capture();

  assert.equal(
    run(["compile", "--machine", "--check", root], captured.streams, {
      ...env,
      AGENT_INSTRUCTIONS_CODEX_DIR: "codex",
    }),
    1,
  );
  assert.match(captured.err.join("\n"), /AGENT_INSTRUCTIONS_CODEX_DIR is "codex", which is not an absolute path/);
});

/*
 * The shape this tool had before AINST-57, and the flag forgotten: a provider directory
 * is an output, never a source or a repository, and the configured machine source
 * compiled without the flag would get a repository's files written into it.
 */

test("--machine on Claude Code's directory is refused, pointing to the new shape", () => {
  const { home, env } = legacyMachine("");
  const claude = join(home, ".claude");
  const before = snapshot(home);
  const captured = capture();

  assert.equal(
    run(["init", "--machine", claude], captured.streams, { ...env, AGENT_INSTRUCTIONS_MACHINE_ROOT: claude }),
    1,
  );
  assert.equal(run(["compile", "--machine", "--check", claude], captured.streams, env), 1);

  const printed = captured.err.join("\n");
  assert.match(printed, /Claude Code's directory/);
  assert.match(printed, /repository of its own/);
  assert.match(printed, /init --machine/);
  assert.deepEqual(snapshot(home), before);
});

test("--machine on a source that holds or lies in a provider directory is refused", () => {
  const { home, env } = legacyMachine("");
  const inside = join(home, ".claude", "source");
  mkdirSync(join(inside, AUTHORING_AREA), { recursive: true });
  const captured = capture();

  assert.equal(run(["compile", "--machine", "--check", home], captured.streams, env), 1);
  assert.match(captured.err.join("\n"), /holds .*Claude Code's directory/);
  assert.equal(run(["compile", "--machine", "--check", inside], captured.streams, env), 1);
  assert.match(captured.err.join("\n"), /is inside .*Claude Code's directory/);
});

test("a command without --machine on a provider directory or the machine source is refused", () => {
  const { home, root, env } = legacyMachine("");
  const captured = capture();

  assert.equal(run(["init", join(home, ".claude")], captured.streams, env), 1);
  assert.match(captured.err.join("\n"), /is Claude Code's directory, .*not a repository/);
  assert.equal(run(["compile", root], captured.streams, env), 1);
  assert.match(captured.err.join("\n"), /Add --machine/);
  assert.equal(existsSync(join(home, ".claude", AUTHORING_AREA)), false);
  assert.equal(existsSync(join(root, "AGENTS.md")), false);
});

/*
 * One more shape of the same path argument: a trailing slash, which a shell's tab
 * completion adds and `resolve` normalizes away.
 */

test("a trailing slash on the path does not defeat the root check", () => {
  const { root, env } = legacyMachine("");
  const captured = capture();

  assert.equal(run(["init", "--machine", `${root}/`], captured.streams, env), 0);
  assert.deepEqual(captured.err, []);
});

/*
 * ADR-010 end to end: a skill's resource directory reaches every copy of the skill, is
 * rewritten only when it changes, is compared by `--check` as bytes, and is pruned with
 * the file that produced it.
 */
test("a skill's resource files reach every copy, stay idempotent and are pruned", () => {
  const target = sampleTarget();
  const resources = join(target, AUTHORING_AREA, "skills", "deploy");
  mkdirSync(join(resources, "scripts"), { recursive: true });
  writeFileSync(join(resources, "scripts", "release.sh"), "#!/bin/sh\necho release\n");
  writeFileSync(join(resources, "logo.png"), Buffer.from([0x89, 0x50, 0xff, 0x00]));

  assert.equal(run(["compile", target], capture().streams), 0);
  for (const copy of [".agents/skills/deploy", ".claude/skills/deploy"]) {
    assert.equal(read(target, `${copy}/scripts/release.sh`), "#!/bin/sh\necho release\n");
    assert.deepEqual(
      readFileSync(join(target, copy, "logo.png")),
      Buffer.from([0x89, 0x50, 0xff, 0x00]),
    );
  }

  const again = capture();
  assert.equal(run(["compile", target], again.streams), 0);
  assert.match(again.out.join("\n"), /already up to date/);

  // A changed binary resource is drift, reported as a sentence rather than a line diff.
  writeFileSync(join(resources, "logo.png"), Buffer.from([0x89, 0x50, 0xfe, 0x00]));
  const check = capture();
  assert.equal(run(["compile", "--check", target], check.streams), 1);
  assert.match(
    check.out.join("\n"),
    /\.claude\/skills\/deploy\/logo\.png is a binary file, and its compiled bytes differ/,
  );

  rmSync(join(resources, "scripts"), { recursive: true });
  const prune = capture();
  assert.equal(run(["compile", target], prune.streams), 0);
  assert.match(prune.out.join("\n"), /pruned\s+\.agents\/skills\/deploy\/scripts\/release\.sh/);
  assert.equal(existsSync(join(target, ".claude", "skills", "deploy", "scripts")), false);
});

/*
 * AINST-58 in a repository: an executable resource is executable in both copies, a copy
 * that lost the bit is reported by `--check` in git's mode lines, and one compile puts it
 * back (ADR-010).
 */
test("an executable resource keeps its bit in every copy, and a lost bit is drift", () => {
  const target = sampleTarget();
  const resources = join(target, AUTHORING_AREA, "skills", "deploy", "scripts");
  mkdirSync(resources, { recursive: true });
  writeFileSync(join(resources, "release.sh"), "#!/bin/sh\necho release\n");
  chmodSync(join(resources, "release.sh"), 0o755);
  writeFileSync(join(resources, "notes.txt"), "plain\n");
  chmodSync(join(resources, "notes.txt"), 0o644);

  assert.equal(run(["compile", target], capture().streams), 0);
  for (const copy of [".agents/skills/deploy", ".claude/skills/deploy"]) {
    assert.equal(isExecutableAt(target, `${copy}/scripts/release.sh`), true, copy);
    assert.equal(isExecutableAt(target, `${copy}/scripts/notes.txt`), false, copy);
  }

  chmodSync(join(target, ".claude", "skills", "deploy", "scripts", "release.sh"), 0o644);
  const check = capture();
  assert.equal(run(["compile", "--check", target], check.streams), 1);
  assert.deepEqual(check.out.slice(0, 1), [
    "  would write   .claude/skills/deploy/scripts/release.sh",
  ]);
  assert.match(
    check.out.join("\n"),
    /old mode 100644\nnew mode 100755\n--- \.claude\/skills\/deploy\/scripts\/release\.sh \(committed\)/,
  );

  const fix = capture();
  assert.equal(run(["compile", target], fix.streams), 0);
  assert.match(fix.out.join("\n"), /wrote\s+\.claude\/skills\/deploy\/scripts\/release\.sh/);
  assert.equal(isExecutableAt(target, ".claude/skills/deploy/scripts/release.sh"), true);
  assert.equal(run(["compile", "--check", target], capture().streams), 0);
});

/*
 * Up to 0.1.0 a repository whose `.agentflow.yaml` kept a subset of rules also got
 * `AGENTS.pod.md`, and its manifest listed that file. The tool reads no such
 * configuration any more (ADR-011, as revised), so the next compile prunes the file the
 * way it prunes any output it no longer produces, with no step of its own, and says
 * nothing about the configuration that is still there.
 */
test("a pod file an earlier version wrote is pruned, and the check then passes", () => {
  const target = sampleTarget();
  assert.equal(run(["compile", target], capture().streams), 0);
  const agentflowYaml =
    "version: 1\nagent_instructions:\n  keep:\n    - CLAUDE.md\n    - .claude/rules/git.md\n";
  writeFileSync(join(target, ".agentflow.yaml"), agentflowYaml, "utf8");
  writeFileSync(join(target, "AGENTS.pod.md"), read(target, "CLAUDE.md"), "utf8");
  const manifestPath = join(target, ...MANIFEST_PATH.split("/"));
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  manifest.generated = [...manifest.generated, "AGENTS.pod.md"].sort();
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");

  const captured = capture();
  assert.equal(run(["compile", target], captured.streams), 0);
  const report = captured.out.join("\n");
  assert.match(report, /pruned\s+AGENTS\.pod\.md/);
  assert.doesNotMatch(report, /warning/);
  assert.equal(existsSync(join(target, "AGENTS.pod.md")), false);
  assert.doesNotMatch(read(target, MANIFEST_PATH), /AGENTS\.pod\.md/);
  // The configuration is the repository's own, and stays as it was.
  assert.equal(read(target, ".agentflow.yaml"), agentflowYaml);

  const check = capture();
  assert.equal(run(["compile", "--check", target], check.streams), 0);
});
