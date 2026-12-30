#!/usr/bin/env node
import { run } from "./cli.ts";

/**
 * The last boundary before Node prints a stack trace. Every error a command raises
 * (a missing file, an unparseable one, a refused write) becomes a single line on
 * stderr and exit code 1 here, rather than reaching the user as an unhandled
 * exception.
 */
try {
  process.exitCode = run(process.argv.slice(2), {
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`),
  });
} catch (error) {
  process.stderr.write(
    `${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
}
