import assert from "node:assert/strict";
import { test } from "node:test";

import {
  commandFusionWarnings,
  compileCapabilities,
  machineCapabilityFiles,
  repositoryCapabilityFiles,
  resolveBlocks,
  unreachedBlockWarnings,
  type CapabilityKind,
} from "./capability-compiler.ts";
import type { Fragment } from "./fragments.ts";
import type { Provider, ProviderBlock, RawProviderBlock } from "./provider-blocks.ts";
import type { OutputFile } from "./rendering.ts";
import { textOf } from "./test-support/content.ts";

/**
 * A fragment as the loader would hand one over, so these tests exercise the compiler
 * and not the loader. The area's own fixture covers the two together
 * (`src/compile.test.ts`).
 */
function fragment(
  kind: Fragment["kind"],
  name: string,
  overrides: Partial<Fragment> = {},
): Fragment {
  return {
    sourcePath: `${kind}s/${name}.md`,
    absolutePath: `/nowhere/${kind}s/${name}.md`,
    name,
    kind,
    core: false,
    description: `What ${name} is for.`,
    tags: [],
    blocks: [],
    resources: [],
    body: `\n# ${name}\n\nThe body.\n`,
    ...overrides,
  };
}

const skill = fragment("skill", "deploy");
const subagent = fragment("subagent", "critic");
/** The shape FR-11 is about: the same name and the same body as the skill above. */
const command = fragment("command", "deploy", { description: undefined });

/** `compileCapabilities` with the kinds a given test is not about left empty. */
function compile(fragments: {
  skills?: readonly Fragment[];
  commands?: readonly Fragment[];
  subagents?: readonly Fragment[];
} = {}) {
  return compileCapabilities({
    skills: fragments.skills ?? [],
    commands: fragments.commands ?? [],
    subagents: fragments.subagents ?? [],
  });
}

function compiled() {
  return compile({
    skills: [skill],
    commands: [command],
    subagents: [subagent],
  });
}

function contentAt(files: readonly OutputFile[], path: string): string {
  const found = files.find((file) => file.path === path);
  assert.ok(found !== undefined, `${path} was not produced`);
  return textOf(found.content);
}

/*
 * The paths. What these assert is a finding rather than a preference: Skills converge on
 * `.agents/skills/` and Subagents converge nowhere (`docs/PROVIDERS.md`, "Skills:
 * convergence", "Subagents: convergence"; `src/capability-compiler.ts`).
 */

test("a skill reaches every provider through two files, not four", () => {
  assert.deepEqual(
    repositoryCapabilityFiles(compile({ skills: [skill] })).map(
      (file) => file.path,
    ),
    [".agents/skills/deploy/SKILL.md", ".claude/skills/deploy/SKILL.md"],
  );
});

test("a subagent gets one file per provider that reads one, and none for Codex", () => {
  assert.deepEqual(
    repositoryCapabilityFiles(compile({ subagents: [subagent] })).map(
      (file) => file.path,
    ),
    [
      ".claude/agents/critic.md",
      ".agents/agents/critic/agent.md",
      ".opencode/agents/critic.md",
    ],
  );
});

test("a command becomes a file for the two providers that have the mechanism", () => {
  assert.deepEqual(
    repositoryCapabilityFiles(compile({ skills: [skill], commands: [command] }))
      .filter((file) => file.sourcePath === command.sourcePath)
      .map((file) => file.path),
    [".claude/commands/deploy.md", ".opencode/commands/deploy.md"],
  );
});

// ADR-005, as amended in AINST-26: with no skill of its name, a command reaches Codex and
// Antigravity as a skill of its own, by name only where honoured, and carries no provider block.
test("a command with no skill of its name becomes one for Codex and Antigravity", () => {
  const release = fragment("command", "release", {
    blocks: resolved("command", raw("claude", 3, 'argument-hint: "[version]"')),
  });

  const repository = repositoryCapabilityFiles(compile({ commands: [release] }));
  assert.deepEqual(
    repository.map((file) => file.path),
    [
      ".claude/commands/release.md",
      ".opencode/commands/release.md",
      ".agents/skills/release/SKILL.md",
    ],
  );
  assert.equal(
    contentAt(repository, ".agents/skills/release/SKILL.md"),
    "---\nname: release\ndescription: What release is for.\n" +
      "disable-model-invocation: true\n---\n# release\n\nThe body.\n",
  );

  const machine = machineCapabilityFiles(compile({ commands: [release] }));
  assert.deepEqual(
    machine.filter((file) => file.path.endsWith("SKILL.md")).map((file) => file.path),
    [
      ".agents/skills/release/SKILL.md",
      ".gemini/config/skills/release/SKILL.md",
    ],
  );
});

// With a skill of its name, Codex and Antigravity get the command through that skill, so
// no command-shaped file and no stand-in skill is written for them.
//
// Asserted as the exact set rather than as the absence of a Codex-shaped path, because
// there is no such shape to look for: both read `.agents/`, so a stray
// `.agents/commands/` would pass any check written around their names.
test("no Codex or Antigravity path is produced for a command that has its skill", () => {
  const commandPaths = (files: readonly { path: string }[]) =>
    files.map((file) => file.path).filter((path) => path.includes("command"));

  assert.deepEqual(commandPaths(repositoryCapabilityFiles(compiled())), [
    ".claude/commands/deploy.md",
    ".opencode/commands/deploy.md",
  ]);
  assert.deepEqual(commandPaths(machineCapabilityFiles(compiled())), [
    ".claude/commands/deploy.md",
    ".config/opencode/commands/deploy.md",
  ]);
});

// In a repository Codex reads no subagent file at all; at machine level it reads
// `~/.codex/agents/<name>.toml` (`docs/PROVIDERS.md`, "Codex: subagents", "Codex:
// machine-level paths"), so the same fragment reaches Codex under one mapping only
// (ADR-005, as amended in AINST-23).
test("a subagent reaches Codex at machine level and not in a repository", () => {
  assert.equal(
    repositoryCapabilityFiles(compiled()).some((file) => file.path.includes("codex")),
    false,
  );
  assert.ok(
    machineCapabilityFiles(compiled()).some(
      (file) => file.path === ".codex/agents/critic.toml",
    ),
  );
});

// The shape Codex accepts without a warning: the three keys it requires, the body as a
// literal multi-line string (`docs/PROVIDERS.md`, "Codex: machine-level paths").
test("Codex's subagent file is TOML carrying the three keys it requires", () => {
  const files = machineCapabilityFiles(compile({ subagents: [subagent] }));

  assert.equal(
    contentAt(files, ".codex/agents/critic.toml"),
    [
      'name = "critic"',
      'description = "What critic is for."',
      "developer_instructions = '''",
      "# critic",
      "",
      "The body.",
      "'''",
      "",
    ].join("\n"),
  );
});

test("a body a literal string cannot hold becomes an escaped basic string", () => {
  const quoting = fragment("subagent", "quoting", {
    description: String.raw`Says "hi" and \ back`,
    body: String.raw`Holds ''' and a "quote" and a \ backslash.` + "\n",
  });
  const files = machineCapabilityFiles(compile({ subagents: [quoting] }));

  assert.equal(
    contentAt(files, ".codex/agents/quoting.toml"),
    [
      'name = "quoting"',
      String.raw`description = "Says \"hi\" and \\ back"`,
      'developer_instructions = """',
      String.raw`Holds ''' and a \"quote\" and a \\ backslash.`,
      '"""',
      "",
    ].join("\n"),
  );
});

test("the machine mapping sends the same fragments to each provider's global path", () => {
  assert.deepEqual(
    machineCapabilityFiles(compiled()).map((file) => file.path),
    [
      ".claude/skills/deploy/SKILL.md",
      ".agents/skills/deploy/SKILL.md",
      ".gemini/config/skills/deploy/SKILL.md",
      // The same two command files a repository gets, OpenCode's settled by AINST-25.
      ".claude/commands/deploy.md",
      ".config/opencode/commands/deploy.md",
      ".claude/agents/critic.md",
      // Antigravity's global subagents mirror its project shape, a directory holding
      // `agent.md`, where the other two are a flat file (AINST-19).
      ".gemini/config/agents/critic/agent.md",
      ".config/opencode/agents/critic.md",
      // Codex's personal subagents, the one TOML artifact (AINST-23).
      ".codex/agents/critic.toml",
    ],
  );
});

test("every produced file names the fragment it came from", () => {
  for (const files of [
    repositoryCapabilityFiles(compiled()),
    machineCapabilityFiles(compiled()),
  ]) {
    for (const file of files) {
      assert.ok(
        file.sourcePath !== undefined,
        `${file.path} carries no sourcePath, so a conflict could not name it`,
      );
    }
  }
});

/*
 * The file shapes, each copied from the probe fixture that was actually verified
 * (`experiments/probe-subagent-*`, `experiments/probe/.agents/skills/`).
 */

test("a skill's body is identical in both copies, and so is its frontmatter", () => {
  const files = repositoryCapabilityFiles(compile({ skills: [skill] }));
  const [first, second] = files;

  assert.equal(first?.content, second?.content);
  assert.equal(
    first?.content,
    "---\nname: deploy\ndescription: What deploy is for.\n---\n# deploy\n\nThe body.\n",
  );
});

test("Claude Code's and Antigravity's subagent files are byte-identical", () => {
  const files = repositoryCapabilityFiles(compile({ subagents: [subagent] }));

  assert.equal(
    contentAt(files, ".claude/agents/critic.md"),
    contentAt(files, ".agents/agents/critic/agent.md"),
  );
  assert.equal(
    contentAt(files, ".claude/agents/critic.md"),
    "---\nname: critic\ndescription: What critic is for.\n---\n# critic\n\nThe body.\n",
  );
});

// OpenCode resolves the agent's name from the file name (`docs/PROVIDERS.md`, "OpenCode:
// subagents"). A field it does not read is not one this tool invents.
test("OpenCode's subagent file carries mode and no name", () => {
  const files = repositoryCapabilityFiles(compile({ subagents: [subagent] }));

  assert.equal(
    contentAt(files, ".opencode/agents/critic.md"),
    "---\ndescription: What critic is for.\nmode: subagent\n---\n# critic\n\nThe body.\n",
  );
});

test("one fragment's body is the same text in every artifact it produces", () => {
  const bodies = new Set(
    repositoryCapabilityFiles(compile({ subagents: [subagent] })).map((file) =>
      textOf(file.content).slice(
        textOf(file.content).lastIndexOf("\n---\n") + "\n---\n".length,
      ),
    ),
  );

  assert.deepEqual([...bodies], ["# critic\n\nThe body.\n"]);
});

test("a command with no description is its body and nothing else", () => {
  const files = repositoryCapabilityFiles(compile({ commands: [command] }));

  assert.equal(
    contentAt(files, ".claude/commands/deploy.md"),
    contentAt(files, ".opencode/commands/deploy.md"),
  );
  assert.equal(contentAt(files, ".claude/commands/deploy.md"), "# deploy\n\nThe body.\n");
});

// Written because Claude Code shows it in the command list it injects at session start
// (`docs/PROVIDERS.md`, "Claude Code: commands"), and never a `name`, which both providers
// take from the file name.
test("a command's description is written where the fragment authored one", () => {
  const files = repositoryCapabilityFiles(
    compile({ commands: [fragment("command", "deploy")] }),
  );

  assert.equal(
    contentAt(files, ".opencode/commands/deploy.md"),
    "---\ndescription: What deploy is for.\n---\n# deploy\n\nThe body.\n",
  );
});

test("a description containing a colon survives into every artifact", () => {
  const tricky = fragment("skill", "broker", {
    description: "Use when a release is due: build, tag, publish.",
  });

  for (const file of repositoryCapabilityFiles(compile({ skills: [tricky] }))) {
    assert.match(
      textOf(file.content),
      /^description: "Use when a release is due: build, tag, publish\."$/m,
      `${file.path} would not parse as YAML`,
    );
  }
});

/*
 * The two wiring mistakes. Both are the caller's rather than an author's, so they are
 * loud rather than collected, the same stance `compileRules` takes.
 */

test("a fragment of the wrong kind is a wiring error, not silently skipped", () => {
  assert.throws(() => compile({ skills: [command] }), /is kind: command/);
  assert.throws(() => compile({ commands: [skill] }), /is kind: skill/);
  assert.throws(
    () =>
      compile({
        subagents: [fragment("rule", "git", { description: undefined })],
      }),
    /is kind: rule/,
  );
});

test("a fragment with no description is a wiring error: the loader refuses one", () => {
  assert.throws(
    () =>
      compile({ skills: [fragment("skill", "deploy", { description: undefined })] }),
    /carries no description/,
  );
});

test("an empty set of fragments produces no file rather than an empty one", () => {
  assert.deepEqual(repositoryCapabilityFiles(compile()), []);
  assert.deepEqual(machineCapabilityFiles(compile()), []);
});

/*
 * The fusion warnings. Every file above is written either way; what these report is a
 * command fragment whose content never reaches Codex or Antigravity, which have no
 * command artifact of their own to carry it (FR-11).
 */

// The pair the sample fixture carries: one name, one body, and a description on the skill
// alone. A command need not carry one (ADR-005), and the skill's is then simply the only
// description those two providers have, which is the intended shape rather than a gap.
test("a correctly fused pair warns about nothing", () => {
  assert.deepEqual(commandFusionWarnings([skill], [command]), []);
});

// Since AINST-26 such a command becomes a skill for Codex and Antigravity (see above),
// so there is nothing left unreachable to warn about.
test("a command with no skill of its name is no warning", () => {
  assert.deepEqual(commandFusionWarnings([], [fragment("command", "release")]), []);
});

// The worse of the two cases, and the reason this ticket has a check at all: the pair
// exists, so nothing looks missing, and Codex and Antigravity quietly invoke the skill's
// wording instead of the command's.
// The function is called once per compile and the two mappings write a command for
// different providers (`--machine` for Claude Code alone), so a message naming who does
// get it would be false on one of them.
test("a warning names the two providers left out and no others", () => {
  const [drifted] = commandFusionWarnings(
    [skill],
    [fragment("command", "deploy", { description: undefined, body: "Other.\n" })],
  );

  for (const warning of [drifted ?? ""]) {
    assert.match(warning, /Codex/);
    assert.match(warning, /Antigravity/);
    assert.doesNotMatch(warning, /OpenCode/);
    assert.doesNotMatch(warning, /Claude Code/);
  }
});

test("a command whose body has drifted from its skill's is reported", () => {
  const [warning, ...rest] = commandFusionWarnings(
    [skill],
    [fragment("command", "deploy", { description: undefined, body: "Other.\n" })],
  );

  assert.deepEqual(rest, []);
  assert.match(warning ?? "", /their bodies differ/);
});

test("a command whose own description has drifted from its skill's is reported too", () => {
  const [warning, ...rest] = commandFusionWarnings(
    [skill],
    [fragment("command", "deploy", { description: "Something else." })],
  );

  assert.deepEqual(rest, []);
  assert.match(warning ?? "", /their descriptions differ/);
});

test("both kinds of drift in one pair are reported in one line", () => {
  const [warning] = commandFusionWarnings(
    [skill],
    [fragment("command", "deploy", { description: "Else.", body: "Other.\n" })],
  );

  assert.match(warning ?? "", /their bodies and descriptions differ/);
});

// The compiled artifacts are what matter, and `normalizeBody` has already trimmed the
// blank line every author leaves below the frontmatter.
test("blank lines around a body are not drift, since neither artifact keeps them", () => {
  assert.deepEqual(
    commandFusionWarnings(
      [skill],
      [
        fragment("command", "deploy", {
          description: undefined,
          body: "\n\n# deploy\n\nThe body.\n\n\n",
        }),
      ],
    ),
    [],
  );
});

// The fusion is by name, so a pair that differs in case is two names: the skill becomes
// `/Deploy` and the command wanted `/deploy`.
test("a name differing in case is no counterpart, so the command gets a skill of its own", () => {
  assert.deepEqual(commandFusionWarnings([fragment("skill", "Deploy")], [command]), []);
  const described = fragment("command", "deploy");
  assert.ok(
    repositoryCapabilityFiles(
      compile({ skills: [fragment("skill", "Deploy")], commands: [described] }),
    ).some((file) => file.path === ".agents/skills/deploy/SKILL.md"),
  );
});

test("compiling the same fragments twice renders byte-identical output", () => {
  assert.deepEqual(
    repositoryCapabilityFiles(compiled()),
    repositoryCapabilityFiles(compiled()),
  );
});

/*
 * Provider blocks (ADR-009). Which blocks a file carries, which keys a block may not
 * touch and which blocks meet all come from the mappings' rows, so these tests are about
 * the rows as much as about the blocks.
 */

/** A block as the parser hands it over, its lines numbered from the key's line on. */
function raw(provider: Provider, line: number, ...lines: string[]): RawProviderBlock {
  return {
    provider,
    line,
    lines: lines.map((text, index) => ({ text, line: line + 1 + index })),
  };
}

function resolved(kind: CapabilityKind, ...blocks: RawProviderBlock[]): ProviderBlock[] {
  const resolution = resolveBlocks(kind, blocks);
  assert.deepEqual(resolution.problems, []);
  return resolution.blocks;
}

function problems(kind: CapabilityKind, ...blocks: RawProviderBlock[]): string[] {
  return resolveBlocks(kind, blocks).problems.map(
    (problem) => `${problem.line}: ${problem.message}`,
  );
}

const skillWithBlocks = fragment("skill", "deploy", {
  blocks: resolved(
    "skill",
    raw("claude", 4, "disable-model-invocation: true"),
    raw("codex", 6, "metadata:", "  owner: release"),
    raw("opencode", 9, "metadata:", "  owner: release", "license: MIT"),
  ),
});

test("each skill copy carries the blocks of exactly the providers that read it", () => {
  const files = repositoryCapabilityFiles(compile({ skills: [skillWithBlocks] }));

  // Codex, Antigravity and OpenCode read `.agents/skills/`; the entry Codex and OpenCode
  // both wrote is written once.
  assert.equal(
    contentAt(files, ".agents/skills/deploy/SKILL.md"),
    "---\nname: deploy\ndescription: What deploy is for.\n" +
      "metadata:\n  owner: release\nlicense: MIT\n---\n# deploy\n\nThe body.\n",
  );
  // Claude Code and OpenCode read `.claude/skills/`: OpenCode reads both copies and lists
  // one, so its block is in both, and Claude Code's is here alone.
  assert.equal(
    contentAt(files, ".claude/skills/deploy/SKILL.md"),
    "---\nname: deploy\ndescription: What deploy is for.\n" +
      "disable-model-invocation: true\nmetadata:\n  owner: release\nlicense: MIT\n" +
      "---\n# deploy\n\nThe body.\n",
  );
});

// At machine level `~/.agents/skills/` reaches Codex and OpenCode but not Antigravity,
// which has a global directory of its own, so the readers of each copy differ from the
// repository's (`docs/PROVIDERS.md`, "Machine-level paths: convergence").
test("the machine mapping sends each block to its own readers' copies", () => {
  const files = machineCapabilityFiles(compile({ skills: [skillWithBlocks] }));

  assert.match(contentAt(files, ".claude/skills/deploy/SKILL.md"), /disable-model-invocation/);
  assert.match(contentAt(files, ".agents/skills/deploy/SKILL.md"), /license: MIT/);
  assert.doesNotMatch(
    contentAt(files, ".agents/skills/deploy/SKILL.md"),
    /disable-model-invocation/,
  );
  assert.equal(
    contentAt(files, ".gemini/config/skills/deploy/SKILL.md"),
    "---\nname: deploy\ndescription: What deploy is for.\n---\n# deploy\n\nThe body.\n",
  );
});

test("a subagent's block reaches only its own provider's file", () => {
  const critic = fragment("subagent", "critic", {
    blocks: resolved(
      "subagent",
      raw("claude", 4, "tools: Read, Grep"),
      raw("antigravity", 6, "x: 1"),
      raw("opencode", 8, "permission:", "  edit: deny"),
    ),
  });
  const files = repositoryCapabilityFiles(compile({ subagents: [critic] }));

  assert.match(contentAt(files, ".claude/agents/critic.md"), /^tools: Read, Grep$/m);
  assert.doesNotMatch(contentAt(files, ".claude/agents/critic.md"), /^x: 1$/m);
  assert.match(contentAt(files, ".agents/agents/critic/agent.md"), /^x: 1$/m);
  assert.equal(
    contentAt(files, ".opencode/agents/critic.md"),
    "---\ndescription: What critic is for.\nmode: subagent\npermission:\n  edit: deny\n" +
      "---\n# critic\n\nThe body.\n",
  );
});

// A command with no description of its own has no frontmatter at all, until a block
// gives it something to carry.
test("a command gains frontmatter from a block even without a description", () => {
  const withHint = fragment("command", "deploy", {
    description: undefined,
    blocks: resolved("command", raw("claude", 3, 'argument-hint: "[version]"')),
  });
  const files = repositoryCapabilityFiles(compile({ commands: [withHint] }));

  assert.equal(
    contentAt(files, ".claude/commands/deploy.md"),
    '---\nargument-hint: "[version]"\n---\n# deploy\n\nThe body.\n',
  );
  assert.equal(contentAt(files, ".opencode/commands/deploy.md"), "# deploy\n\nThe body.\n");
});

test("a block for a provider with no command file points at the skill instead", () => {
  for (const provider of ["codex", "antigravity"] as const) {
    const [found] = problems("command", raw(provider, 3, "x: 1"));
    assert.match(found ?? "", /^3: .* has no command file of its own/);
    assert.match(found ?? "", /Put it on the kind: skill fragment of the same name/);
  }
});

// A block is written in the language of its file (ADR-009), and Codex's subagent file is
// TOML, so its block is read as TOML: keys first, then a table, all of it verbatim.
test("a codex: block on a subagent is TOML and lands after the three required keys", () => {
  const critic = fragment("subagent", "critic", {
    blocks: resolved(
      "subagent",
      raw(
        "codex",
        4,
        'model_reasoning_effort = "high"',
        "",
        "[mcp_servers.probe]",
        'command = "true"',
      ),
    ),
  });
  const files = machineCapabilityFiles(compile({ subagents: [critic] }));

  assert.equal(
    contentAt(files, ".codex/agents/critic.toml"),
    [
      'name = "critic"',
      'description = "What critic is for."',
      "developer_instructions = '''",
      "# critic",
      "",
      "The body.",
      "'''",
      'model_reasoning_effort = "high"',
      "[mcp_servers.probe]",
      'command = "true"',
      "",
    ].join("\n"),
  );
  // It reaches Codex's file alone, and nothing in a repository, where that is a warning.
  assert.doesNotMatch(contentAt(files, ".claude/agents/critic.md"), /model_reasoning_effort/);
  const [warning] = unreachedBlockWarnings("repository", [critic]);
  assert.match(warning ?? "", /the codex: block reaches nothing under this target/);
});

test("a codex: block may not set a key Codex's file already carries", () => {
  const [found] = problems("subagent", raw("codex", 3, "developer_instructions = 'x'"));
  assert.match(
    found ?? "",
    /sets developer_instructions, which this tool writes into Codex's file/,
  );
});

test("a block cannot set a field the tool writes itself", () => {
  const found = problems(
    "subagent",
    raw("claude", 3, "name: other", "description: other"),
    raw("opencode", 6, "mode: primary"),
  );

  assert.equal(found.length, 3);
  assert.match(found[0] ?? "", /^4: .*sets name, which this tool takes from the fragment's file name/);
  assert.match(found[1] ?? "", /^5: .*sets description, which this tool writes into Claude Code's file/);
  assert.match(found[2] ?? "", /^7: .*sets mode, which this tool writes into OpenCode's file/);
});

// `name` is reserved even where the tool writes none, because the provider reads the name
// from the file name there and a block stating another would be a second source for it.
test("name is reserved in a command block too", () => {
  const [found] = problems("command", raw("claude", 3, "name: other"));
  assert.match(found ?? "", /sets name/);
});

test("two readers of one skill file writing a key differently are refused", () => {
  const found = problems(
    "skill",
    raw("codex", 3, "metadata: a"),
    raw("opencode", 5, "metadata: b"),
  );

  assert.equal(found.length, 1);
  assert.match(found[0] ?? "", /^6: the codex: and opencode: blocks both set metadata, differently/);
});

// Claude Code's block never meets Codex's or Antigravity's: no file under either mapping
// is read by both, so they may say different things.
test("blocks that never share a file may disagree", () => {
  const blocks = resolved(
    "skill",
    raw("claude", 3, "metadata: a"),
    raw("codex", 5, "metadata: b"),
    raw("antigravity", 7, "metadata: b"),
  );

  assert.equal(blocks.length, 3);
});

test("a block reaching nothing under this mapping is a warning, not a refusal", () => {
  // Codex has a subagent file at machine level and none in a repository.
  const withBlock = fragment("subagent", "critic", {
    blocks: resolved("subagent", raw("codex", 3, 'model = "x"')),
  });

  assert.deepEqual(unreachedBlockWarnings("machine", [withBlock]), []);
  const [warning] = unreachedBlockWarnings("repository", [withBlock]);
  assert.match(
    warning ?? "",
    /In subagents\/critic\.md, the codex: block reaches nothing under this target, since Codex receives no kind: subagent file here\. It is written when compiled for --machine\./,
  );
});

// ADR-010: every copy of a skill gets its resources, under both mappings, with the path
// they had below the resource directory and the executable bit of their source.
test("a skill's resources are copied beside every SKILL.md it becomes", () => {
  const withResources = fragment("skill", "deploy", {
    resources: [
      { path: "scripts/release.sh", content: "#!/bin/sh\n", executable: true },
      { path: "logo.png", content: new Uint8Array([0x89, 0x50]), executable: false },
    ],
  });

  const repository = repositoryCapabilityFiles(compile({ skills: [withResources] }));
  assert.deepEqual(
    repository.map((file) => file.path),
    [
      ".agents/skills/deploy/SKILL.md",
      ".agents/skills/deploy/scripts/release.sh",
      ".agents/skills/deploy/logo.png",
      ".claude/skills/deploy/SKILL.md",
      ".claude/skills/deploy/scripts/release.sh",
      ".claude/skills/deploy/logo.png",
    ],
  );
  assert.deepEqual(
    repository.find((file) => file.path.endsWith("logo.png"))?.content,
    new Uint8Array([0x89, 0x50]),
  );

  const machine = machineCapabilityFiles(compile({ skills: [withResources] }));
  assert.equal(machine.filter((file) => file.path.endsWith("release.sh")).length, 3);

  // Every copy of the script is executable and no copy of anything else is, the
  // rendered SKILL.md included.
  for (const files of [repository, machine]) {
    for (const file of files) {
      assert.equal(file.executable === true, file.path.endsWith("release.sh"), file.path);
    }
  }
});
