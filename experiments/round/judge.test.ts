import assert from "node:assert/strict";
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { makeScratchDir } from "../../src/test-support/paths.ts";
import { antigravity, duplicateCopies, judgeAntigravity, taggedRules } from "./antigravity.ts";
import { judgeClaude } from "./claude.ts";
import { codexSkills, copiesAmong, judgeCodex } from "./codex.ts";
import { instructionsIn, judgeOpenCode, listing, type Listings } from "./opencode.ts";
import { expectationsFor, type Expectation, type Provider } from "./outputs.ts";
import { findExecutable, locateIn, NoAnswerError, run, textIn, type Workspace } from "./processes.ts";
import type { Judgement } from "./provider.ts";
import { exitCode, report, type Outcome } from "./report.ts";

/*
 * The answers below are cut down from what the CLIs printed or sent in the tenth round,
 * Antigravity's in the eleventh, with the paths replaced.
 */

const workspace = { home: "/w/home", repository: "/w/repo", scratch: "/w/tmp" };
const locate = (expectation: Expectation): string => locateIn(workspace, expectation);

function expected(provider: Provider, repository: string[], machine: string[] = []): Expectation[] {
  return [...expectationsFor("repository", repository), ...expectationsFor("machine", machine)].filter(
    (expectation) => expectation.provider === provider,
  );
}

function missing(judgements: readonly Judgement[]): string[] {
  return judgements.filter(({ loaded }) => !loaded).map(({ expectation }) => expectation.path);
}

// Claude Code

const init = JSON.stringify({
  type: "system", subtype: "init",
  skills: ["probe-repo-skill"], agents: ["claude", "probe-repo-subagent"],
  slash_commands: ["probe-repo-skill", "probe-repo-command"],
});
const claudeFiles = [
  "CLAUDE.md", ".claude/rules/probe-repo-plain.md", ".claude/skills/probe-repo-skill/SKILL.md",
  ".claude/commands/probe-repo-command.md", ".claude/agents/probe-repo-subagent.md",
];
const hooks = ["/w/repo/CLAUDE.md", "/w/repo/.claude/rules/probe-repo-plain.md"].map((file_path) =>
  JSON.stringify({ hook_event_name: "InstructionsLoaded", file_path, load_reason: "session_start" }));

test("Claude Code: the init event and the hook together cover every kind", () => {
  const expectations = expected("claude", claudeFiles);
  assert.deepEqual(missing(judgeClaude({ events: init, hooks, debugLog: "" }, expectations, locate)), []);
});

test("Claude Code: a file it leaves out is named, with the reason from its debug log", () => {
  const debugLog = "2026-12-24T16:40:04Z [DEBUG] [CLAUDE.md] not loading /w/repo/CLAUDE.md: it is in a scratchpad.";
  const judgements = judgeClaude(
    { events: init.replaceAll("probe-repo-subagent", "other"), hooks: hooks.slice(1), debugLog },
    expected("claude", claudeFiles),
    locate,
  );
  assert.deepEqual(missing(judgements), ["CLAUDE.md", ".claude/agents/probe-repo-subagent.md"]);
  assert.equal(judgements[0]?.reason, "not loading /w/repo/CLAUDE.md: it is in a scratchpad.");
});

test("Claude Code: a missing init event or list is no answer rather than a missing file", () => {
  const ask = (events: string) => () => judgeClaude({ events, hooks: [], debugLog: "" }, [], locate);
  assert.throws(ask("not json\n"), NoAnswerError);
  assert.throws(ask(JSON.stringify({ type: "system", subtype: "init", skills: [] })), /no list "agents"/);
  const silent = () => judgeClaude({ events: init, hooks: [], debugLog: "" }, expected("claude", claudeFiles), locate);
  assert.throws(silent, NoAnswerError, "no hook and no reason");
});

// Codex

const codexText = (skills: readonly string[]): string =>
  [
    "### Skill roots",
    "- `r0` = `/w/home/.agents/skills`",
    "- `r1` = `/w/home/.codex/skills/.system`",
    "- `r2` = `/w/repo/.agents/skills`",
    "### Available skills",
    "- imagegen: (file: r1/imagegen/SKILL.md)",
    ...skills,
  ].join("\n");
const codexPrompt = (skills: readonly string[], instructions: string, role: string): string =>
  JSON.stringify([
    { type: "additional_tools", tools: [{ description: `Available roles:\n${role}` }] },
    { role: "developer", content: [{ type: "input_text", text: codexText(skills) }] },
    { role: "user", content: [{ type: "input_text", text: instructions }] },
  ]);
const codexExpected = expected(
  "codex",
  ["AGENTS.md", ".agents/skills/probe-repo-skill/SKILL.md", ".agents/skills/probe-repo-command/SKILL.md"],
  [".codex/AGENTS.md", ".codex/agents/probe-machine-subagent.toml"],
);
const repoSkills = [
  "- probe-repo-skill: (file: r2/probe-repo-skill/SKILL.md)",
  // How earlier versions listed one, with the description.
  "- probe-repo-command: MAGIC-REPO-COMMAND-LISTED (file: r2/probe-repo-command/SKILL.md)",
];

test("Codex: rules, skills by their resolved root and the subagent's role are all found", () => {
  const output = codexPrompt(
    repoSkills,
    "MAGIC-MACHINE-RULE-CORE MAGIC-MACHINE-RULE-PLAIN MAGIC-REPO-RULE-CORE MAGIC-REPO-RULE-PLAIN",
    "probe-machine-subagent: {\nMAGIC-MACHINE-SUBAGENT-LISTED\n}",
  );
  assert.deepEqual(missing(judgeCodex(output, codexExpected, locate)), []);
});

test("Codex: an AGENTS.md that lost a rule, a skill and a subagent are each reported", () => {
  const output = codexPrompt(repoSkills.slice(1), "MAGIC-MACHINE-RULE-CORE MAGIC-MACHINE-RULE-PLAIN MAGIC-REPO-RULE-CORE", "");
  assert.deepEqual(missing(judgeCodex(output, codexExpected, locate)), [
    "AGENTS.md", ".agents/skills/probe-repo-skill/SKILL.md", ".codex/agents/probe-machine-subagent.toml",
  ]);
});

test("Codex: a prompt without a skill list is no answer", () => {
  assert.throws(() => judgeCodex("[]", codexExpected, locate), NoAnswerError);
  assert.throws(() => judgeCodex("error", codexExpected, locate), NoAnswerError);
});

test("Codex: a skill or role list in another form is no answer", () => {
  const other = "### Available skills\n- probe-repo-skill (path: /w/repo/.agents/skills/probe-repo-skill/SKILL.md)";
  assert.throws(() => codexSkills(other), NoAnswerError);
  assert.throws(() => codexSkills("### Available skills\n- x: (file: r9/x/SKILL.md)"), NoAnswerError);
  const output = codexPrompt(repoSkills, "", "").replace("Available roles:", "Roles:");
  assert.throws(() => judgeCodex(output, codexExpected, locate), /no roles/);
});

test("the copies of the duplicate skill are told apart by where their files lie", () => {
  const files = codexSkills(codexText([
    "- probe-dupe: (file: r2/probe-dupe/SKILL.md)",
    "- probe-dupe: (file: r0/probe-dupe/SKILL.md)",
  ]));
  assert.deepEqual([...copiesAmong(files, workspace)], ["repository", "machine"]);
  assert.deepEqual([...copiesAmong(new Set(["/w/home/.agents/skills/probe-dupe/SKILL.md"]), workspace)], ["machine"]);
  assert.deepEqual([...copiesAmong(new Set(["/w/home/.agents/skills/other/SKILL.md"]), workspace)], []);
});

// OpenCode

const listings: Listings = {
  skill: [{ name: "probe-repo-skill", path: "/w/repo/.agents/skills/probe-repo-skill/SKILL.md" }],
  command: [{ name: "probe-repo-command" }],
  agent: [{ name: "probe-repo-subagent" }],
};
const request = [
  "You are a coding agent.",
  "Instructions from: /w/home/.config/opencode/AGENTS.md\nMAGIC-MACHINE-RULE-CORE\nMAGIC-MACHINE-RULE-PLAIN\n",
  "Instructions from: /w/repo/AGENTS.md\nMAGIC-REPO-RULE-CORE\nMAGIC-REPO-RULE-PLAIN",
].join("\n");
const openCodeExpected = expected(
  "opencode",
  [
    "AGENTS.md", ".agents/skills/probe-repo-skill/SKILL.md",
    ".opencode/commands/probe-repo-command.md", ".opencode/agents/probe-repo-subagent.md",
  ],
  [".config/opencode/AGENTS.md"],
);

test("OpenCode: the lists and the recorded request cover every kind", () => {
  assert.deepEqual(missing(judgeOpenCode(listings, ["a title", request], openCodeExpected, locate)), []);
});

test("OpenCode: rules count only from the file they were compiled into", () => {
  const fallback = request.replace("/w/repo/AGENTS.md", "/w/repo/CLAUDE.md");
  assert.deepEqual(missing(judgeOpenCode(listings, [fallback], openCodeExpected, locate)), ["AGENTS.md"]);
  assert.deepEqual([...instructionsIn("none")], []);
});

test("OpenCode: a skill read from another copy is not the compiled one", () => {
  const other = { ...listings, skill: [{ name: "probe-repo-skill", path: "/w/repo/.claude/skills/probe-repo-skill/SKILL.md" }] };
  assert.deepEqual(missing(judgeOpenCode(other, [request], openCodeExpected, locate)), [
    ".agents/skills/probe-repo-skill/SKILL.md",
  ]);
});

test("OpenCode: a list without its built-in entry is still filling, and no request is no answer", () => {
  assert.equal(listing("skill", JSON.stringify({ location: {}, data: [] })), undefined);
  assert.equal(listing("skill", "Unauthorized"), undefined);
  assert.equal(listing("agent", JSON.stringify({ data: [{ name: "Build" }] }))?.length, 1);
  assert.throws(() => judgeOpenCode(listings, [], openCodeExpected, locate), NoAnswerError);
  const unnamed = request.replaceAll("Instructions from:", "Rules:");
  assert.throws(() => judgeOpenCode(listings, [unnamed], openCodeExpected, locate), /without naming the files/);
  assert.equal(missing(judgeOpenCode(listings, ["no rules"], openCodeExpected, locate)).length, 2);
});

// Antigravity

const session = `<USER_REQUEST>
x
</USER_REQUEST>
Available subagents:
- probe-repo-subagent: MAGIC-REPO-SUBAGENT-LISTED, the probe subagent of the repository target.

</subagents>
<skills>
Available skills:
- probe-dupe (/w/repo/.agents/skills/probe-dupe/SKILL.md): MAGIC-REPO-DUPE-LISTED, the repository copy of a skill both targets have.
- probe-repo-skill (/w/repo/.agents/skills/probe-repo-skill/SKILL.md): MAGIC-REPO-SKILL-LISTED, the probe skill of the repository target.

</skills>
<user_rules>
<RULE[user_global]>
# Probe machine core rule

MAGIC-MACHINE-RULE-CORE

# Probe machine plain rule

MAGIC-MACHINE-RULE-PLAIN

</RULE[user_global]>
<RULE[/w/repo/AGENTS.md]>
# Probe repo core rule

MAGIC-REPO-RULE-CORE

# Probe repo plain rule

MAGIC-REPO-RULE-PLAIN

</RULE[/w/repo/AGENTS.md]>
<RULE[/w/repo/.agents/rules/probe-repo-core.md]>
# Probe repo core rule

MAGIC-REPO-RULE-CORE

</RULE[/w/repo/.agents/rules/probe-repo-core.md]>
</user_rules>`;
const invoked = `/probe-repo-command is a [Slash Command]:
<SKILL>The user has explicitly invoked the (probe-repo-command) skill. You must strictly follow the instructions in this skill to process their request. The path to the skill file is:
/w/repo/.agents/skills/probe-repo-command/SKILL.md
Here are its contents:
MAGIC-REPO-COMMAND-BODY</SKILL>`;
const antigravityExpected = expected(
  "antigravity",
  [
    "AGENTS.md", ".agents/rules/probe-repo-core.md", ".agents/skills/probe-repo-skill/SKILL.md",
    ".agents/skills/probe-repo-command/SKILL.md", ".agents/agents/probe-repo-subagent/agent.md",
  ],
  [".gemini/GEMINI.md"],
);
const agyAnswer = {
  agents: "probe-machine-subagent\nprobe-repo-subagent\n",
  session: [session],
  commands: new Map([["probe-repo-command", [invoked]]]),
};

test("Antigravity: rules by their tag, skills, an invoked command and the agent list", () => {
  assert.deepEqual(missing(judgeAntigravity(agyAnswer, antigravityExpected, locate)), []);
});

test("Antigravity: a rule that arrives through another file only is reported", () => {
  const without = session.replaceAll("/w/repo/.agents/rules/probe-repo-core.md", "/w/repo/other.md");
  const answer = { ...agyAnswer, session: [without], agents: "probe-repo-subagent-two" };
  assert.deepEqual(missing(judgeAntigravity(answer, antigravityExpected, locate)), [
    ".agents/rules/probe-repo-core.md", ".agents/agents/probe-repo-subagent/agent.md",
  ]);
  assert.equal(taggedRules(session).length, 3);
});

test("Antigravity: no request or an unreadable one is no answer, a silent command only for itself", () => {
  const judge = (answer: Partial<typeof agyAnswer>) => () =>
    judgeAntigravity({ ...agyAnswer, ...answer }, antigravityExpected, locate);
  assert.throws(judge({ session: [] }), NoAnswerError);
  assert.throws(judge({ session: [session.replaceAll("RULE[", "FILE[")] }), /without the tags/);
  assert.throws(judge({ agents: "" }), NoAnswerError);
  const silent = judge({ commands: new Map() })().filter(({ loaded }) => !loaded);
  assert.deepEqual(silent.map(({ unanswered }) => unanswered), ["agy sent no request for /probe-repo-command"]);
  assert.throws(() => duplicateCopies([]), NoAnswerError);
  assert.deepEqual([...duplicateCopies([session])], ["repository"]);
  assert.deepEqual([...duplicateCopies([session.replaceAll("MAGIC-REPO-DUPE", "MAGIC-MACHINE-DUPE")])], ["machine"]);
});

test("Antigravity: the run goes to the recording endpoint, with a stand-in for agy", async () => {
  const scratch = makeScratchDir("probe-agy");
  try {
    const own: Workspace = { home: join(scratch, "home"), repository: join(scratch, "repo"), scratch: join(scratch, "tmp") };
    for (const directory of Object.values(own)) mkdirSync(directory);
    const agy = join(scratch, "agy.mjs");
    // Sends its prompt and one rule where the gateway variable points, as agy does.
    writeFileSync(agy, `#!${process.execPath}
const args = process.argv.slice(2);
if (args.includes("agent")) console.log("probe-repo-subagent");
else {
  const file = process.cwd() + "/AGENTS.md";
  const text = "<RULE[" + file + "]>MAGIC-REPO-RULE-CORE MAGIC-REPO-RULE-PLAIN</RULE[" + file + "]> MAGIC-REPO-DUPE-LISTED "
    + (args.at(-1) === "/probe-repo-command" ? "MAGIC-REPO-COMMAND-BODY" : "MAGIC-REPO-SKILL-LISTED");
  await fetch(process.env.AGY_LLM_GATEWAY_URL + "/v1beta/models", { method: "POST", body: JSON.stringify({ text }) });
}
`);
    chmodSync(agy, 0o755);
    const judgements = await antigravity.ask(agy, own, antigravityExpected);
    assert.deepEqual(missing(judgements), [".agents/rules/probe-repo-core.md", ".gemini/GEMINI.md"]);
    assert.deepEqual([...((await antigravity.askDuplicate?.(agy, own)) ?? [])], ["repository"]);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

// The report and the helpers

test("the report names a failed output by its path, and only a failure fails the round", () => {
  const [expectation] = expected("codex", [], [".codex/AGENTS.md"]);
  assert.ok(expectation);
  const asked = (loaded: boolean): Outcome => ({
    name: "Codex", status: "asked", version: "1", judgements: [{ expectation, loaded }],
  });
  const skipped: Outcome = { name: "OpenCode", status: "skipped", reason: "opencode is not installed" };
  assert.match(report([asked(false), skipped]), /FAILED {2}machine rules +~\/\.codex\/AGENTS\.md: not loaded/);
  assert.match(report([asked(true), skipped]), /OpenCode: skipped, opencode is not installed/);
  const unanswered: Outcome = {
    name: "Codex", status: "asked", version: "1", judgements: [{ expectation, loaded: false, unanswered: "silence" }],
  };
  assert.match(report([unanswered]), /AGENTS\.md: no answer, silence/);
  assert.equal(exitCode([unanswered]), 1);
  assert.equal(exitCode([asked(true), skipped]), 0);
  assert.equal(exitCode([asked(false), skipped]), 1);
  assert.equal(exitCode([asked(true), { name: "x", status: "no answer", reason: "r" }]), 1);
  assert.equal(exitCode([skipped]), 1, "a round that asked nobody verified nothing");
});

test("an executable is found on the given PATH only, and text is read out of nested JSON", () => {
  assert.equal(findExecutable("sh", "/nowhere"), undefined);
  assert.equal(findExecutable("sh", "/nowhere:/bin"), "/bin/sh");
  assert.equal(textIn([{ a: "x\ny" }, ["z"], 1]), "x\ny\nz\n");
});

test("a run past its limit is no answer, even while a helper of its own holds the pipes open", async () => {
  const helper = `require("node:child_process").spawn("sleep", ["4"], { detached: true, stdio: "inherit" }); setTimeout(() => {}, 9000)`;
  const options = { cwd: "/", env: { PATH: process.env["PATH"] ?? "" }, seconds: 0.5 };
  const started = Date.now();
  await assert.rejects(run(process.execPath, ["-e", helper], options), NoAnswerError);
  assert.equal((await run(process.execPath, ["-e", helper], { ...options, partial: true })).stdout, "");
  assert.ok(Date.now() - started < 3500, "it waited for the helper");
});
