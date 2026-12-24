import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";

import { run, type CliStreams } from "./cli.ts";
import { AUTHORING_AREA } from "./fragments.ts";
import { MACHINE_ROOT_VARIABLE } from "./global-locations.ts";
import { PACKAGES_FILE, packageCollisions, type PackageSkill } from "./package-reader.ts";
import { fixturesRoot, makeScratchDir } from "./test-support/paths.ts";
import {
  copyFixtureTarget,
  copyMachineTarget,
  isExecutableAt,
  snapshot,
  type MachineFixture,
} from "./test-support/targets.ts";

/*
 * The Package Reader end to end (ADR-013, FR-28 to FR-33): a machine source copied from
 * `sample-repo`, a scratch home beside it, and `test/fixtures/package-skills/` copied into
 * that home as the one package its declaration names. Every run goes through the CLI with
 * the fixture's environment and nothing inherited, so what is asserted is what a person
 * running `compile --machine` sees.
 */

const scratch = makeScratchDir("packages");

after(() => {
  rmSync(scratch, { recursive: true, force: true });
});

let next = 0;

/** Where the fixture package lands in the home, and how the declaration names it. */
const PACKAGE = "~/dev/pkg/agent-skills";

/** The three machine-level skill directories, each relative to the home (FR-28, §4.1). */
const SKILL_DIRECTORIES = [".claude/skills", ".agents/skills", ".gemini/config/skills"];

/** Every file the fixture package's two skills hold. */
const SKILL_FILES = [
  "folded/SKILL.md",
  "folded/notes.txt",
  "folded/scripts/run.sh",
  "quoted/SKILL.md",
];

interface PackagedMachine extends MachineFixture {
  /** The fixture package, as copied into the home. */
  readonly pkg: string;
}

function at(root: string, relativePath: string): string {
  return join(root, ...relativePath.split("/"));
}

/** Writes the declaration, as JSON when given a value and verbatim when given text. */
function declare(root: string, declaration: unknown): void {
  writeFileSync(
    join(root, AUTHORING_AREA, PACKAGES_FILE),
    typeof declaration === "string" ? declaration : JSON.stringify(declaration, null, 2),
    "utf8",
  );
}

/** Copies the fixture package to `relativePath` below the home, its script executable. */
function placePackage(home: string, relativePath: string): string {
  const pkg = at(home, relativePath);
  mkdirSync(join(pkg, ".."), { recursive: true });
  cpSync(join(fixturesRoot, "package-skills"), pkg, { recursive: true });
  chmodSync(join(pkg, "folded", "scripts", "run.sh"), 0o755);
  return pkg;
}

/** A machine source declaring the fixture package, which lies in its home. */
function packagedMachine(): PackagedMachine {
  const machine = copyMachineTarget(scratch, "sample-repo", `machine-${(next += 1)}`);
  const pkg = placePackage(machine.home, "dev/pkg/agent-skills");
  declare(machine.root, { packages: [{ path: PACKAGE }] });
  return { ...machine, pkg };
}

interface Ran {
  code: number;
  out: string;
  err: string;
}

function compile(machine: Pick<MachineFixture, "root" | "env">, ...flags: string[]): Ran {
  const out: string[] = [];
  const err: string[] = [];
  const streams: CliStreams = { out: (line) => out.push(line), err: (line) => err.push(line) };
  const code = run(["compile", ...flags, "--machine", machine.root], streams, machine.env);
  return { code, out: out.join("\n"), err: err.join("\n") };
}

/** Every file below `root`, dot files included, by content checksum and mode. */
function checksums(root: string): Map<string, string> {
  const sums = new Map<string, string>();
  for (const entry of readdirSync(root, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    const digest = createHash("sha256").update(readFileSync(path)).digest("hex");
    sums.set(path.slice(root.length + 1), `${digest} ${lstatSync(path).mode.toString(8)}`);
  }
  return sums;
}

// AC "Placement", with "byte for byte" and "stays executable".
test("every file of every package skill is copied byte for byte into the three skill directories", () => {
  const machine = packagedMachine();
  const ran = compile(machine);
  assert.equal(ran.code, 0, ran.err);

  for (const directory of SKILL_DIRECTORIES) {
    for (const file of SKILL_FILES) {
      const copy = at(machine.home, `${directory}/${file}`);
      assert.ok(existsSync(copy), copy);
      assert.deepEqual(readFileSync(copy), readFileSync(at(machine.pkg, file)), copy);
    }
    assert.ok(isExecutableAt(machine.home, `${directory}/folded/scripts/run.sh`), directory);
    assert.equal(isExecutableAt(machine.home, `${directory}/folded/notes.txt`), false);
    // What lies beside the skills, or behind a dot, belongs to no skill.
    assert.equal(existsSync(at(machine.home, `${directory}/README.md`)), false);
    assert.equal(existsSync(at(machine.home, `${directory}/.drafts`)), false);
  }
  // The frontmatter is copied as the package wrote it, every key a provider might read.
  assert.match(
    readFileSync(at(machine.home, ".gemini/config/skills/folded/SKILL.md"), "utf8"),
    /^---\n# A comment above a key[^]*disable-model-invocation: true\nmetadata:\n {2}owner: package\n---\n/,
  );
  // The own skill is still there beside them, and OpenCode's skills directory, which only
  // the links used to fill, is written by no compile (ADR-013).
  assert.ok(existsSync(at(machine.home, ".claude/skills/deploy/SKILL.md")));
  assert.equal(existsSync(at(machine.home, ".config/opencode/skills")), false);
  // Named where a person finds them, like every other file a compile writes.
  assert.ok(ran.out.includes(`  wrote   ${at(machine.home, ".agents/skills/quoted/SKILL.md")}`));
});

// AC "Idempotence" and "Packages untouched".
test("a second compile changes nothing, --check reports nothing, and the package is never touched", () => {
  const machine = packagedMachine();
  const before = checksums(machine.pkg);

  assert.equal(compile(machine).code, 0);
  const home = snapshot(machine.home);

  const again = compile(machine);
  assert.equal(again.code, 0, again.err);
  assert.match(again.out, /already up to date, nothing was written/);
  const check = compile(machine, "--check");
  assert.equal(check.code, 0, check.out);

  assert.deepEqual(snapshot(machine.home), home);
  assert.deepEqual(checksums(machine.pkg), before);
});

// AC "Pruning", the first half.
test("a skill removed from its package is pruned from every skill directory", () => {
  const machine = packagedMachine();
  assert.equal(compile(machine).code, 0);

  rmSync(join(machine.pkg, "quoted"), { recursive: true });
  const ran = compile(machine);
  assert.equal(ran.code, 0, ran.err);

  for (const directory of SKILL_DIRECTORIES) {
    assert.equal(existsSync(at(machine.home, `${directory}/quoted`)), false, directory);
    assert.ok(existsSync(at(machine.home, `${directory}/folded/SKILL.md`)), directory);
    assert.ok(ran.out.includes(`  pruned  ${at(machine.home, `${directory}/quoted/SKILL.md`)}`));
  }
});

// AC "Pruning", the second half, for both ways a package leaves the declaration.
test("a package removed from the declaration is pruned from every skill directory", () => {
  for (const remove of [
    (root: string) => declare(root, { packages: [] }),
    (root: string) => rmSync(join(root, AUTHORING_AREA, PACKAGES_FILE)),
  ]) {
    const machine = packagedMachine();
    assert.equal(compile(machine).code, 0);

    remove(machine.root);
    const ran = compile(machine);
    assert.equal(ran.code, 0, ran.err);

    for (const directory of SKILL_DIRECTORIES) {
      for (const skill of ["folded", "quoted"]) {
        assert.equal(existsSync(at(machine.home, `${directory}/${skill}`)), false, directory);
      }
      assert.ok(existsSync(at(machine.home, `${directory}/deploy/SKILL.md`)), directory);
    }
  }
});

/**
 * One refusal: what to break after a first, valid compile, and what the message has to
 * say. Breaking a package that compiled is the case that matters, since a compile that
 * wrote the rest would prune the broken package's skills; so "nothing is written" is
 * shown as a home that still holds every copy of the first run, untouched by the refused
 * ones.
 */
interface Refusal {
  name: string;
  breakIt: (machine: PackagedMachine) => void;
  says: readonly RegExp[];
}

function packageAt(machine: PackagedMachine, relativePath: string): string {
  return placePackage(machine.home, relativePath);
}

function rewrite(path: string, from: RegExp, to: string): void {
  const text = readFileSync(path, "utf8");
  assert.match(text, from);
  writeFileSync(path, text.replace(from, to), "utf8");
}

const REFUSALS: readonly Refusal[] = [
  // A declaration of the wrong shape.
  {
    name: "a declaration that is not JSON",
    breakIt: ({ root }) => declare(root, '{ "packages": [ '),
    says: [/is not valid JSON/],
  },
  {
    name: "a declaration that is not an object",
    breakIt: ({ root }) => declare(root, [{ path: PACKAGE }]),
    says: [/does not hold an object/],
  },
  {
    name: "a declaration with an unknown key",
    breakIt: ({ root }) => declare(root, { packages: [{ path: PACKAGE }], sources: [] }),
    says: [/has the key "sources", which the declaration does not take/],
  },
  {
    name: "a declaration whose packages are not a list",
    breakIt: ({ root }) => declare(root, { packages: PACKAGE }),
    says: [/has a "packages" key that is not a list/],
  },
  {
    name: "an entry that is a bare string",
    breakIt: ({ root }) => declare(root, { packages: [PACKAGE] }),
    says: [/packages\[0\] is not an object with a "path"/],
  },
  {
    name: "an entry with an unknown key",
    breakIt: ({ root }) => declare(root, { packages: [{ path: PACKAGE, skip: ["quoted"] }] }),
    says: [/packages\[0\] has the key "skip", which an entry does not take/],
  },
  // A path in the wrong form.
  {
    name: "an absolute path",
    breakIt: ({ root, pkg }) => declare(root, { packages: [{ path: pkg }] }),
    says: [/packages\[0\], "\/\S+agent-skills", is absolute/],
  },
  {
    name: "a path without ~/",
    breakIt: ({ root }) => declare(root, { packages: [{ path: "dev/pkg/agent-skills" }] }),
    says: [/"dev\/pkg\/agent-skills", does not start with ~\//],
  },
  {
    name: "a path that climbs out of the home",
    breakIt: ({ root }) => declare(root, { packages: [{ path: "~/../elsewhere" }] }),
    says: [/"~\/\.\.\/elsewhere", climbs out of the home directory/],
  },
  {
    name: "a path declared twice",
    breakIt: ({ root }) =>
      declare(root, { packages: [{ path: PACKAGE }, { path: `${PACKAGE}/` }] }),
    says: [/packages\[1\], "~\/dev\/pkg\/agent-skills\/", declares \S+ a second time/],
  },
  // A path inside an output directory, or holding one.
  {
    name: "a package inside an output directory",
    breakIt: (machine) => {
      packageAt(machine, ".claude/vendor");
      declare(machine.root, { packages: [{ path: "~/.claude/vendor" }] });
    },
    says: [/~\/\.claude\/vendor \(\S+\) lies inside Claude Code's directory/],
  },
  {
    name: "a package holding the output directories",
    breakIt: ({ root }) => declare(root, { packages: [{ path: "~/" }] }),
    says: [/~\/ \(\S+\) holds Claude Code's directory/],
  },
  // A missing package.
  {
    name: "a missing package",
    breakIt: ({ root }) =>
      declare(root, { packages: [{ path: PACKAGE }, { path: "~/dev/not-cloned" }] }),
    says: [/~\/dev\/not-cloned \(\S+not-cloned\) does not exist/, /skipping it would prune/],
  },
  {
    name: "a package that is a file",
    breakIt: (machine) => {
      writeFileSync(join(machine.home, "dev", "skills.md"), "# Not a directory\n");
      declare(machine.root, { packages: [{ path: "~/dev/skills.md" }] });
    },
    says: [/~\/dev\/skills\.md \(\S+\) is not a directory/],
  },
  // A package holding no skill, or a SKILL.md at its top level.
  {
    name: "a package holding no skill",
    breakIt: ({ pkg }) => {
      rmSync(join(pkg, "folded"), { recursive: true });
      rmSync(join(pkg, "quoted"), { recursive: true });
    },
    says: [/~\/dev\/pkg\/agent-skills \(\S+\) holds no skill/],
  },
  {
    name: "a single skill declared as a package",
    breakIt: ({ root }) => declare(root, { packages: [{ path: `${PACKAGE}/folded` }] }),
    says: [
      /agent-skills\/folded \(\S+\) has a SKILL\.md at its top level/,
      /Declare its parent directory, ~\/dev\/pkg\/agent-skills, instead/,
    ],
  },
  // A skill without SKILL.md.
  {
    name: "a skill without SKILL.md",
    breakIt: ({ pkg }) => renameSync(join(pkg, "quoted", "SKILL.md"), join(pkg, "quoted", "skill.txt")),
    says: [/~\/dev\/pkg\/agent-skills\/quoted has no SKILL\.md/],
  },
  // A name that differs from its directory.
  {
    name: "a name that differs from its directory",
    breakIt: ({ pkg }) => rewrite(join(pkg, "quoted", "SKILL.md"), /name: "quoted"/, "name: quotes"),
    says: [/agent-skills\/quoted\/SKILL\.md, line 2, declares name "quotes", and its directory is named "quoted"/],
  },
  {
    name: "a skill without a name",
    breakIt: ({ pkg }) => rewrite(join(pkg, "quoted", "SKILL.md"), /name: "quoted"\n/, ""),
    says: [/agent-skills\/quoted\/SKILL\.md has no name in its frontmatter/],
  },
  {
    name: "a skill named what no path segment can be",
    breakIt: ({ pkg }) => {
      cpSync(join(pkg, "quoted"), join(pkg, "back\\slash"), { recursive: true });
      rewrite(join(pkg, "back\\slash", "SKILL.md"), /name: "quoted"/, 'name: "back\\slash"');
    },
    says: [/agent-skills\/back\\slash is named "back\\slash", and a backslash is a path separator/],
  },
  // A missing description, where a block scalar one is accepted (the placement test).
  {
    name: "a skill without a description",
    breakIt: ({ pkg }) => rewrite(join(pkg, "quoted", "SKILL.md"), /description: .*\n/, ""),
    says: [/agent-skills\/quoted\/SKILL\.md has no description in its frontmatter/],
  },
  {
    name: "a block-scalar description with nothing in it",
    breakIt: ({ pkg }) =>
      rewrite(join(pkg, "folded", "SKILL.md"), /description: >-\n(?: {2}.*\n)+/, "description: >-\n"),
    says: [/agent-skills\/folded\/SKILL\.md has an empty description in its frontmatter/],
  },
  {
    name: "a SKILL.md with no frontmatter",
    breakIt: ({ pkg }) => writeFileSync(join(pkg, "quoted", "SKILL.md"), "# Quoted\n\nNo frontmatter.\n"),
    says: [/agent-skills\/quoted\/SKILL\.md does not open with a closed frontmatter block/],
  },
  // A symlink inside a skill, and one beside the skills.
  {
    name: "a symlink inside a skill",
    breakIt: ({ pkg }) =>
      symlinkSync(join(pkg, "folded", "notes.txt"), join(pkg, "folded", "scripts", "linked.txt")),
    says: [/agent-skills\/folded\/scripts\/linked\.txt is a symlink inside a package skill/],
  },
  {
    name: "a symlink in a package",
    breakIt: ({ pkg }) => symlinkSync(join(pkg, "folded"), join(pkg, "linked")),
    says: [/~\/dev\/pkg\/agent-skills\/linked is a symlink in a package/],
  },
  {
    name: "a file whose path holds a backslash",
    breakIt: ({ pkg }) => writeFileSync(join(pkg, "folded", "a\\b.txt"), "Unplaceable.\n"),
    says: [/agent-skills\/folded\/a\\b\.txt has a backslash in its path/],
  },
  // A collision with an own skill, an own command, or another package skill.
  {
    name: "a package skill named like an own skill and command",
    breakIt: ({ pkg }) => {
      renameSync(join(pkg, "quoted"), join(pkg, "deploy"));
      rewrite(join(pkg, "deploy", "SKILL.md"), /name: "quoted"/, "name: deploy");
    },
    says: [
      /agent-skills\/deploy is a package skill named "deploy", and the machine source's \.agent-instructions\/skills\/deploy\.md \(kind: skill\) and \.agent-instructions\/commands\/deploy\.md \(kind: command\) take the same name/,
    ],
  },
  {
    name: "a package skill named like an own command alone",
    breakIt: ({ root }) =>
      writeFileSync(
        join(root, AUTHORING_AREA, "commands", "quoted.md"),
        "---\nkind: command\ndescription: Says it in quotes.\n---\n\nQuote it.\n",
      ),
    says: [/\.agent-instructions\/commands\/quoted\.md \(kind: command\) takes the same name/],
  },
  {
    name: "a package skill named like an own skill but for case",
    breakIt: ({ pkg }) => {
      renameSync(join(pkg, "quoted"), join(pkg, "Deploy"));
      rewrite(join(pkg, "Deploy", "SKILL.md"), /name: "quoted"/, "name: Deploy");
    },
    says: [/take a name differing from it only in case/],
  },
  {
    name: "a skill in two packages",
    breakIt: (machine) => {
      packageAt(machine, "dev/other/agent-skills");
      rmSync(join(machine.home, "dev", "other", "agent-skills", "folded"), { recursive: true });
      declare(machine.root, {
        packages: [{ path: PACKAGE }, { path: "~/dev/other/agent-skills" }],
      });
    },
    says: [
      /~\/dev\/pkg\/agent-skills\/quoted and ~\/dev\/other\/agent-skills\/quoted are package skills both named "quoted"/,
    ],
  },
  {
    name: "two packages whose skills differ only in case",
    breakIt: (machine) => {
      const other = packageAt(machine, "dev/other/agent-skills");
      rmSync(join(other, "folded"), { recursive: true });
      renameSync(join(other, "quoted"), join(other, "Quoted"));
      rewrite(join(other, "Quoted", "SKILL.md"), /name: "quoted"/, "name: Quoted");
      declare(machine.root, {
        packages: [{ path: PACKAGE }, { path: "~/dev/other/agent-skills" }],
      });
    },
    says: [/whose names \("quoted", "Quoted"\) differ only in case/],
  },
];

for (const refusal of REFUSALS) {
  test(`refused, writing nothing: ${refusal.name}`, () => {
    const machine = packagedMachine();
    assert.equal(compile(machine).code, 0);
    // Taken after the break, since the package lies in the home: what is compared is
    // what the refused runs did, and the first run's copies are part of it.
    refusal.breakIt(machine);
    const home = snapshot(machine.home);
    const pkg = checksums(machine.pkg);

    // Both modes, since `--check` shares the reader and has to refuse the same way.
    for (const flags of [[], ["--check"]]) {
      const ran = compile(machine, ...flags);
      assert.equal(ran.code, 1, `${flags.join(" ")}\n${ran.out}`);
      // The declaration, by where it is, and what `~` stood for on this run.
      assert.ok(ran.err.includes(join(machine.root, AUTHORING_AREA, PACKAGES_FILE)), ran.err);
      assert.ok(ran.err.includes(`~ standing for ${machine.home}`), ran.err);
      assert.match(ran.err, /so nothing was compiled/);
      for (const says of refusal.says) assert.match(ran.err, says);
      assert.equal(ran.out, "");
    }

    assert.deepEqual(snapshot(machine.home), home);
    assert.deepEqual(checksums(machine.pkg), pkg);
  });
}

// "A package that is, holds or lies inside the machine source": a source inside the home,
// which `copyMachineTarget` does not build, since its source lies beside the home.
test("a package inside the machine source is refused", () => {
  const base = join(scratch, `inside-${(next += 1)}`);
  const home = join(base, "home");
  mkdirSync(home, { recursive: true });
  const root = copyFixtureTarget(home, "sample-repo", "source");
  placePackage(home, "source/vendor/agent-skills");
  declare(root, { packages: [{ path: "~/source/vendor/agent-skills" }] });
  const env = { HOME: home, [MACHINE_ROOT_VARIABLE]: root };
  const before = snapshot(home);

  const ran = compile({ root, env });

  assert.equal(ran.code, 1);
  assert.match(ran.err, /~\/source\/vendor\/agent-skills \(\S+\) lies inside the machine source, /);
  assert.deepEqual(snapshot(home), before);
});

// The same for a worktree of the source: the main checkout's packages are refused there
// too, so its check refuses what the main checkout's compile would.
test("a package inside the configured main checkout is refused from a worktree", () => {
  const base = join(scratch, `worktree-${(next += 1)}`);
  const home = join(base, "home");
  mkdirSync(home, { recursive: true });
  const main = copyFixtureTarget(home, "sample-repo", "main");
  placePackage(home, "main/vendor/agent-skills");
  const worktree = copyFixtureTarget(base, "sample-repo", "worktree");
  declare(worktree, { packages: [{ path: "~/main/vendor/agent-skills" }] });
  const env = { HOME: home, [MACHINE_ROOT_VARIABLE]: main };

  const ran = compile({ root: worktree, env }, "--check");

  assert.equal(ran.code, 1);
  assert.match(
    ran.err,
    /~\/main\/vendor\/agent-skills \(\S+\) lies inside the machine source's main checkout, \S+ \(AGENT_INSTRUCTIONS_MACHINE_ROOT\)/,
  );
});

// The guide's way to try a change: every directory pointed at a scratch one, `HOME` left as
// it is. A package inside a directory a CLI reads is refused there as it is by the live
// compile that follows the merge, not only where this run writes.
test("a package inside a live directory is refused while the output goes elsewhere", () => {
  const machine = packagedMachine();
  const out = join(machine.home, "..", "out");
  const env = {
    ...machine.env,
    AGENT_INSTRUCTIONS_CLAUDE_DIR: join(out, ".claude"),
    AGENT_INSTRUCTIONS_CODEX_DIR: join(out, ".codex"),
    AGENT_INSTRUCTIONS_ANTIGRAVITY_DIR: join(out, ".gemini"),
    AGENT_INSTRUCTIONS_OPENCODE_DIR: join(out, ".config", "opencode"),
    AGENT_INSTRUCTIONS_AGENTS_DIR: join(out, ".agents"),
    AGENT_INSTRUCTIONS_STATE_DIR: join(out, ".local", "state", "agent-instructions"),
  };
  placePackage(machine.home, ".claude/vendor");
  declare(machine.root, { packages: [{ path: "~/.claude/vendor" }] });

  const ran = compile({ ...machine, env });

  assert.equal(ran.code, 1);
  assert.match(
    ran.err,
    /~\/\.claude\/vendor \(\S+\) lies inside Claude Code's directory as a CLI reads it, \S+\.claude, which a live compile writes/,
  );
  assert.equal(existsSync(out), false);
});

// "Each where FR-26 resolves it": a package skill follows a directory a variable moved,
// the CLI's own as well as this tool's, as an own skill does.
test("package skills go where the variables put the skill directories", () => {
  const machine = packagedMachine();
  const claude = join(machine.home, "..", "claude-elsewhere");
  const agents = join(machine.home, "..", "agents-elsewhere");
  const env = { ...machine.env, CLAUDE_CONFIG_DIR: claude, AGENT_INSTRUCTIONS_AGENTS_DIR: agents };

  const ran = compile({ ...machine, env });

  assert.equal(ran.code, 0, ran.err);
  const moved = [
    join(claude, "skills"),
    join(agents, "skills"),
    at(machine.home, ".gemini/config/skills"),
  ];
  for (const directory of moved) {
    for (const file of SKILL_FILES) {
      assert.deepEqual(readFileSync(at(directory, file)), readFileSync(at(machine.pkg, file)));
    }
  }
  assert.equal(existsSync(at(machine.home, ".claude/skills")), false);
  assert.equal(existsSync(at(machine.home, ".agents/skills")), false);
});

// A file the compile cannot read is a refusal naming the skill, not a stack trace, and
// the package's other skills are still checked. Skipped as root, who reads it anyway.
test("an unreadable file refuses the compile, naming its skill, and the next skill is still checked", (t) => {
  if (process.getuid?.() === 0) {
    t.skip("root reads a file whatever its mode");
    return;
  }
  const machine = packagedMachine();
  const locked = join(machine.pkg, "folded", "notes.txt");
  chmodSync(locked, 0o000);
  rewrite(join(machine.pkg, "quoted", "SKILL.md"), /description: .*\n/, "");
  try {
    const ran = compile(machine);

    assert.equal(ran.code, 1);
    assert.match(ran.err, /~\/dev\/pkg\/agent-skills\/folded could not be read \(EACCES\)/);
    assert.match(ran.err, /agent-skills\/quoted\/SKILL\.md has no description/);
  } finally {
    chmodSync(locked, 0o644);
  }
});

// The rest of the refusals in one run: every problem is named, not only the first.
test("every problem of a run is named at once", () => {
  const machine = packagedMachine();
  rewrite(join(machine.pkg, "quoted", "SKILL.md"), /description: .*\n/, "");
  declare(machine.root, { packages: [{ path: PACKAGE }, { path: "~/dev/not-cloned" }] });

  const ran = compile(machine);

  assert.equal(ran.code, 1);
  assert.match(ran.err, /^2 problem\(s\) with the packages/);
  assert.match(ran.err, /quoted\/SKILL\.md has no description/);
  assert.match(ran.err, /not-cloned \(\S+\) does not exist/);
});

// Two skills of one package that fold to one name cannot be built on a filesystem that
// folds them, which is the one this suite may run on, so the check is asked directly.
test("two skills of one package whose names fold to one are a collision", () => {
  const skill = (name: string): PackageSkill => ({
    name,
    sourcePath: `~/pkg/${name}`,
    files: [],
  });

  const nfc = "café";
  const nfd = "café";
  assert.match(
    packageCollisions([skill(nfc), skill(nfd)], []).join("\n"),
    /differ only in Unicode normalization/,
  );
  assert.match(
    packageCollisions([skill("Grill"), skill("grill")], []).join("\n"),
    /~\/pkg\/Grill and ~\/pkg\/grill are package skills whose names \("Grill", "grill"\) differ only in case/,
  );
  assert.deepEqual(packageCollisions([skill("grill"), skill("tdd")], []), []);
});

// The unlisted-file guard (ADR-007), as for any output: a hand-placed skill of the same
// name stays, and the message names the package skill that would have replaced it.
test("a package skill does not overwrite a skill directory the manifest does not list", () => {
  const machine = packagedMachine();
  const placed = at(machine.home, ".claude/skills/quoted");
  mkdirSync(placed, { recursive: true });
  writeFileSync(join(placed, "SKILL.md"), "# Placed by hand\n");

  const ran = compile(machine);

  assert.equal(ran.code, 1);
  assert.match(ran.err, /~\/dev\/pkg\/agent-skills\/quoted would replace it/);
  assert.equal(readFileSync(join(placed, "SKILL.md"), "utf8"), "# Placed by hand\n");
});

// The switch on a machine that still has `envi-agent-sync`'s links is ordered (ADR-013,
// "Consequences"): the first compile declaring their packages refuses the link rather
// than writing through it into the package.
test("a linked skill directory refuses the compile rather than being written through", () => {
  const machine = packagedMachine();
  mkdirSync(at(machine.home, ".claude/skills"), { recursive: true });
  symlinkSync(join(machine.pkg, "quoted"), at(machine.home, ".claude/skills/quoted"));
  const pkg = checksums(machine.pkg);

  const ran = compile(machine);

  assert.equal(ran.code, 1);
  assert.match(ran.err, /symlink/);
  assert.deepEqual(checksums(machine.pkg), pkg);
});

// AC "Repositories".
test("a repository whose authoring area declares packages is refused, naming ADR-013", () => {
  const target = copyFixtureTarget(scratch, "sample-repo", `repo-${(next += 1)}`);
  declare(target, { packages: [{ path: PACKAGE }] });
  const before = snapshot(target);
  const err: string[] = [];

  const code = run(["compile", target], { out: () => {}, err: (line) => err.push(line) }, {});

  assert.equal(code, 1);
  assert.match(err.join("\n"), /declares packages, which only a machine-level compile reads \(ADR-013, FR-32\)/);
  assert.ok(err.join("\n").includes(join(target, AUTHORING_AREA, PACKAGES_FILE)));
  assert.deepEqual(snapshot(target), before);
});
