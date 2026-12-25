# Contributing

Issues and pull requests are welcome. For anything bigger than a fix, open an issue first:
the design is written down in [`docs/`](docs/), and a change that contradicts a decision
there needs that decision revisited, not worked around.

**This repository is published from another one.** Development happens in a private
repository, and each commit here is one publication of its state (ADR-014). A pull request
is therefore not merged with the button: its change is applied there, credited to you in the
commit message, and arrives here with the next publication, after which the pull request is
closed with a link to that commit.

## Working on the code

```bash
npm ci          # installs the compiler and the type definitions, and builds once
```

```bash
npm test        # runs the tests straight from the sources, no build step
npm run build   # emits dist/, which is what the linked command runs
npm run check   # build, then typecheck, then tests: run this before a pull request
```

Tests sit next to the code they cover (`src/cli.ts`, `src/cli.test.ts`) and run on the
TypeScript sources directly, using Node's built-in type stripping and `node:test`. That
is why relative imports carry a `.ts` extension: TypeScript rewrites them to `.js` when
it emits `dist/`. Nothing in `src/` may use syntax that type stripping cannot erase
(enums, namespaces, parameter properties); `erasableSyntaxOnly` in `tsconfig.json`
enforces that at compile time rather than leaving it to be discovered at run time.

`src/bin.test.ts` runs the emitted `dist/bin.js` instead of the sources, which is what
proves the build, the `bin` entry and the shebang still work together, and that a compile
works from outside the repository it targets. Those tests skip when `dist/` is absent, so
use `npm run check` (which builds first) as the gate before handing work over.

GitHub Actions runs the same command on every pull request, on Linux and macOS and from the
oldest supported Node upwards (`.github/workflows/tests.yml`).

`npm run probe` asks the installed CLIs what they load of the files a compile writes, and is
for the day after one of them was upgraded ([`docs/PROVIDERS.md`](docs/PROVIDERS.md),
"Running a round"). It lives in `experiments/`; `npm run check` typechecks it and runs its
tests, which start no CLI.

Test input lives in `test/fixtures/` and is committed. Output a test run produces goes to
`.tmp/`, which is gitignored; `src/test-support/paths.ts` is the single place both
locations are resolved, so no test derives them from its own position in the tree, and
`src/test-support/targets.ts` builds the writable copies of a fixture that tests compile.

The floor of Node 22.18 comes from here, not from the compiled command: the tests run on the
TypeScript sources through Node's type stripping, which is on by default only from that
version onward. `.npmrc` sets `engine-strict=true`, so an older Node fails the install with a
version message instead of a confusing syntax error later.

`npm link` puts the command on the PATH, pointing at this working copy, and so does adding
the clone's `bin/` directory to the PATH; use one of them, not both. After a change,
`npm run build` is enough. When a source file was removed, clean first, since `tsc` never
deletes its output: `npm ci --ignore-scripts && npm run clean && npm run build`, which
installs before it cleans, so a failed install leaves the old `dist/` working.

Agents working in this repository read [`AGENTS.md`](AGENTS.md) first.
