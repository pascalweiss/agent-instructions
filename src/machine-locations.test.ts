import assert from "node:assert/strict";
import { mkdirSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";

import {
  liveWriteProblem,
  machineRootProblem,
  repositoryRootProblem,
  resolveMachineLocations,
  type Environment,
  type MachineLocations,
} from "./machine-locations.ts";
import { makeScratchDir } from "./test-support/paths.ts";

/*
 * Where a machine-level run's directories resolve, and which runs may write them
 * (FR-26, FR-27). Nothing here writes a file: the questions are about paths, and the few
 * that need something on disk build it under the scratch directory.
 */

const scratch = makeScratchDir("machine-locations");
after(() => rmSync(scratch, { recursive: true, force: true }));

// Under the scratch directory rather than a made-up `/home/...`, which macOS mounts on
// demand and would make every comparison wait for the automounter.
const HOME = join(scratch, "someone");

/** Resolved with no account home of its own, so nothing but `env` decides the answer. */
function resolved(env: Environment): MachineLocations {
  const locations = resolveMachineLocations(env, null);
  if ("problem" in locations) throw new Error(locations.problem);
  return locations;
}

function pathOf(locations: MachineLocations, prefix: string): string | undefined {
  return locations.providers.find((provider) => provider.spec.defaultPath === prefix)?.path;
}

test("every directory defaults under the home", () => {
  const locations = resolved({ HOME });

  assert.deepEqual(
    locations.providers.map((provider) => [provider.spec.defaultPath, provider.path]),
    [
      [".claude", join(HOME, ".claude")],
      [".codex", join(HOME, ".codex")],
      [".gemini", join(HOME, ".gemini")],
      [".config/opencode", join(HOME, ".config", "opencode")],
      [".agents", join(HOME, ".agents")],
    ],
  );
  assert.equal(locations.state.path, join(HOME, ".local", "state", "agent-instructions"));
  assert.equal(locations.configuredRoot, undefined);
  assert.ok(locations.providers.every((provider) => provider.source === undefined));
});

// One setting moves the directory for the CLI and for this tool at once, for every CLI
// a run showed to honour a variable of its own (`docs/PROVIDERS.md`, "Machine-level
// paths: convergence").
test("a CLI's own variable moves its directory, and the tool's own wins over it", () => {
  const cli = resolved({
    HOME,
    CLAUDE_CONFIG_DIR: "/cfg/claude",
    CODEX_HOME: "/cfg/codex",
    XDG_CONFIG_HOME: "/cfg/xdg",
    XDG_STATE_HOME: "/cfg/state",
  });
  assert.equal(pathOf(cli, ".claude"), "/cfg/claude");
  assert.equal(pathOf(cli, ".codex"), "/cfg/codex");
  assert.equal(pathOf(cli, ".config/opencode"), "/cfg/xdg/opencode");
  assert.equal(cli.state.path, "/cfg/state/agent-instructions");
  // Neither Antigravity nor the shared skills directory follows anything but the tool's
  // own variable, and `~/.agents` stays under the home whatever Codex's is.
  assert.equal(pathOf(cli, ".gemini"), join(HOME, ".gemini"));
  assert.equal(pathOf(cli, ".agents"), join(HOME, ".agents"));

  const own = resolved({
    HOME,
    CLAUDE_CONFIG_DIR: "/cfg/claude",
    AGENT_INSTRUCTIONS_CLAUDE_DIR: "/scratch/claude",
    AGENT_INSTRUCTIONS_ANTIGRAVITY_DIR: "/scratch/gemini",
  });
  assert.equal(pathOf(own, ".claude"), "/scratch/claude");
  assert.equal(pathOf(own, ".gemini"), "/scratch/gemini");
  assert.equal(
    own.providers.find((provider) => provider.spec.defaultPath === ".claude")?.source,
    "AGENT_INSTRUCTIONS_CLAUDE_DIR",
  );
});

// Both of OpenCode's variables set, in the order the tool follows them (`docs/PROVIDERS.md`,
// "OpenCode: machine-level paths").
test("OPENCODE_CONFIG_DIR is followed before XDG_CONFIG_HOME", () => {
  const locations = resolved({
    HOME,
    XDG_CONFIG_HOME: "/cfg/xdg",
    OPENCODE_CONFIG_DIR: "/cfg/opencode",
  });
  assert.equal(pathOf(locations, ".config/opencode"), "/cfg/opencode");
});

// Live is every place the CLI reads in some ordinary environment here, not only the one
// this run resolved, so a run that moved the directory still knows what not to touch.
test("the live places of a directory are its default and every variable of its CLI", () => {
  const locations = resolved({
    HOME,
    XDG_CONFIG_HOME: "/cfg/xdg",
    OPENCODE_CONFIG_DIR: "/cfg/opencode",
    AGENT_INSTRUCTIONS_OPENCODE_DIR: "/scratch/opencode",
  });
  const opencode = locations.providers.find(
    (provider) => provider.spec.defaultPath === ".config/opencode",
  );
  assert.deepEqual(opencode?.live, [
    join(HOME, ".config", "opencode"),
    "/cfg/opencode",
    "/cfg/xdg/opencode",
  ]);
});

test("an empty variable counts as unset", () => {
  const locations = resolved({
    HOME,
    AGENT_INSTRUCTIONS_CODEX_DIR: "",
    CODEX_HOME: "",
    AGENT_INSTRUCTIONS_MACHINE_ROOT: "",
  });
  assert.equal(pathOf(locations, ".codex"), join(HOME, ".codex"));
  assert.equal(locations.configuredRoot, undefined);
});

test("a relative value or a missing home is refused, naming each", () => {
  const relative = resolveMachineLocations({
    HOME,
    AGENT_INSTRUCTIONS_CODEX_DIR: "codex",
    AGENT_INSTRUCTIONS_MACHINE_ROOT: "./source",
  }, null);
  assert.ok("problem" in relative);
  assert.match(relative.problem, /AGENT_INSTRUCTIONS_CODEX_DIR is "codex"/);
  assert.match(relative.problem, /AGENT_INSTRUCTIONS_MACHINE_ROOT is "\.\/source"/);

  const homeless = resolveMachineLocations({}, null);
  assert.ok("problem" in homeless);
  assert.match(homeless.problem, /HOME is not set/);
});

test("two directories that are one, or one inside the other, are refused", () => {
  const same = resolved({ HOME, AGENT_INSTRUCTIONS_AGENTS_DIR: join(HOME, ".claude") });
  assert.match(
    machineRootProblem("/src/machine", same) ?? "",
    /are the same directory/,
  );

  const nested = resolved({
    HOME,
    AGENT_INSTRUCTIONS_STATE_DIR: join(HOME, ".codex", "state"),
  });
  assert.match(
    machineRootProblem("/src/machine", nested) ?? "",
    /lie one inside the other/,
  );
});

test("a source that is, holds or lies inside a directory a run writes is refused", () => {
  const locations = resolved({ HOME });
  assert.match(
    machineRootProblem(join(HOME, ".claude"), locations) ?? "",
    /is Claude Code's directory/,
  );
  assert.match(
    machineRootProblem(join(HOME, ".claude", "src"), locations) ?? "",
    /is inside Claude Code's directory/,
  );
  assert.match(machineRootProblem(HOME, locations) ?? "", /holds Claude Code's directory/);
  assert.equal(machineRootProblem("/src/machine", locations), undefined);
});

test("only the configured root writes the live directories", () => {
  const configured = resolved({ HOME, AGENT_INSTRUCTIONS_MACHINE_ROOT: "/src/machine" });
  assert.equal(liveWriteProblem("/src/machine", configured), undefined);
  assert.match(
    liveWriteProblem("/src/worktree", configured) ?? "",
    /is not the machine source this machine is configured with, \/src\/machine/,
  );

  const unconfigured = resolved({ HOME });
  const problem = liveWriteProblem("/src/machine", unconfigured) ?? "";
  assert.match(problem, /AGENT_INSTRUCTIONS_MACHINE_ROOT is not set/);
  assert.match(problem, /has no default/);
  assert.match(problem, /export AGENT_INSTRUCTIONS_MACHINE_ROOT="\/src\/machine"/);
});

test("another root may write where every directory is away from every live one", () => {
  const scratchHome = "/scratch/home";
  const away = {
    HOME,
    AGENT_INSTRUCTIONS_MACHINE_ROOT: "/src/machine",
    AGENT_INSTRUCTIONS_CLAUDE_DIR: join(scratchHome, ".claude"),
    AGENT_INSTRUCTIONS_CODEX_DIR: join(scratchHome, ".codex"),
    AGENT_INSTRUCTIONS_ANTIGRAVITY_DIR: join(scratchHome, ".gemini"),
    AGENT_INSTRUCTIONS_OPENCODE_DIR: join(scratchHome, ".config", "opencode"),
    AGENT_INSTRUCTIONS_AGENTS_DIR: join(scratchHome, ".agents"),
    AGENT_INSTRUCTIONS_STATE_DIR: join(scratchHome, "state"),
  };
  assert.equal(liveWriteProblem("/src/worktree", resolved(away)), undefined);

  // One left at its default is enough to refuse, and so is one pointed at another
  // provider's live directory, or at one the CLI reads through its own variable.
  const { AGENT_INSTRUCTIONS_STATE_DIR: _state, ...stateLive } = away;
  assert.match(
    liveWriteProblem("/src/worktree", resolved(stateLive)) ?? "",
    /the machine manifest's directory/,
  );
  assert.match(
    liveWriteProblem(
      "/src/worktree",
      resolved({ ...away, AGENT_INSTRUCTIONS_CODEX_DIR: join(HOME, ".claude") }),
    ) ?? "",
    /Codex's directory/,
  );
  assert.match(
    liveWriteProblem(
      "/src/worktree",
      resolved({ ...away, CLAUDE_CONFIG_DIR: join(scratchHome, ".claude") }),
    ) ?? "",
    /Claude Code's directory/,
  );
});

// Paths are compared the way the filesystem sees them, so a directory reached through a
// link is still the live one.
test("a live directory reached through a symlink is still live", () => {
  const home = join(scratch, "home");
  mkdirSync(join(home, ".claude"), { recursive: true });
  const link = join(scratch, "link-to-home");
  symlinkSync(home, link);

  const locations = resolved({
    HOME: home,
    AGENT_INSTRUCTIONS_MACHINE_ROOT: "/src/machine",
    AGENT_INSTRUCTIONS_CLAUDE_DIR: join(link, ".claude"),
  });
  assert.match(liveWriteProblem("/src/worktree", locations) ?? "", /Claude Code's directory/);
});

test("a repository that is a provider directory or the machine source is refused", () => {
  const locations = resolved({ HOME, AGENT_INSTRUCTIONS_MACHINE_ROOT: "/src/machine" });
  assert.match(
    repositoryRootProblem(join(HOME, ".codex"), locations) ?? "",
    /is Codex's directory, .*not a repository/,
  );
  assert.match(repositoryRootProblem("/src/machine", locations) ?? "", /Add --machine/);
  assert.equal(repositoryRootProblem("/src/some-repo", locations), undefined);
});

// The configured root is held to the same rule as the root a run was given: an
// `AGENT_INSTRUCTIONS_MACHINE_ROOT` naming a directory inside a provider directory would
// otherwise let that old shape write the live directories.
test("a configured root inside a provider directory is refused, naming the variable", () => {
  const locations = resolved({
    HOME,
    AGENT_INSTRUCTIONS_MACHINE_ROOT: join(HOME, ".claude", "source"),
  });
  assert.match(
    machineRootProblem("/src/machine", locations) ?? "",
    /which AGENT_INSTRUCTIONS_MACHINE_ROOT names, is inside Claude Code's directory/,
  );
});

// A source inside the live Claude Code directory is the shape before AINST-57 however the
// variables send this run's output, so the root is compared with the live places too.
test("a source in a live provider directory is refused while variables move the output", () => {
  const locations = resolved({
    HOME,
    AGENT_INSTRUCTIONS_CLAUDE_DIR: "/scratch/claude",
    AGENT_INSTRUCTIONS_MACHINE_ROOT: join(HOME, ".claude"),
  });
  const problem = machineRootProblem(join(HOME, ".claude"), locations) ?? "";
  assert.match(problem, /is Claude Code's directory as a CLI reads it/);
  assert.match(problem, /repository of its own/);
});

// `HOME` pointed at a scratch home moves every default, but the CLIs on this machine still
// read the account's real directories, so those stay live.
test("the account's own home counts as live beside a scratch HOME", () => {
  const locations = resolveMachineLocations(
    { HOME, AGENT_INSTRUCTIONS_MACHINE_ROOT: "/src/machine" },
    "/account",
  );
  assert.ok(!("problem" in locations));
  assert.ok(
    locations.providers[1]?.live.includes(join("/account", ".codex")),
    "the account's Codex directory is not live",
  );
  const scratchHome = "/scratch/home";
  const away = resolveMachineLocations(
    {
      HOME,
      AGENT_INSTRUCTIONS_MACHINE_ROOT: "/src/machine",
      AGENT_INSTRUCTIONS_CLAUDE_DIR: join(scratchHome, ".claude"),
      AGENT_INSTRUCTIONS_CODEX_DIR: join("/account", ".codex"),
      AGENT_INSTRUCTIONS_ANTIGRAVITY_DIR: join(scratchHome, ".gemini"),
      AGENT_INSTRUCTIONS_OPENCODE_DIR: join(scratchHome, "opencode"),
      AGENT_INSTRUCTIONS_AGENTS_DIR: join(scratchHome, ".agents"),
      AGENT_INSTRUCTIONS_STATE_DIR: join(scratchHome, "state"),
    },
    "/account",
  );
  assert.ok(!("problem" in away));
  assert.match(liveWriteProblem("/src/worktree", away) ?? "", /Codex's directory/);
});

// Where the filesystem ignores case, a live directory spelled in another case is still the
// live one, for a refusal; the grant of the configured root does not fold, and an
// existing path has its on-disk case anyway.
test("a live directory spelled in another case is still live where case is ignored", (t) => {
  if (process.platform !== "darwin") {
    t.skip("case is folded only where the default filesystem ignores it");
    return;
  }
  const home = join(scratch, "case-home");
  mkdirSync(join(home, ".claude"), { recursive: true });
  const locations = resolved({
    HOME: home,
    AGENT_INSTRUCTIONS_MACHINE_ROOT: "/src/machine",
    AGENT_INSTRUCTIONS_CLAUDE_DIR: join(home, ".CLAUDE"),
  });
  assert.match(liveWriteProblem("/src/worktree", locations) ?? "", /Claude Code's directory/);
});
