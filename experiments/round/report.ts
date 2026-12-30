import type { Judgement } from "./provider.ts";

/** What became of one CLI in a round. */
export type Outcome =
  | {
      readonly name: string;
      readonly status: "asked";
      readonly version: string;
      readonly judgements: readonly Judgement[];
      /** Which copy of the duplicate skill wins; absent where the CLI's listing names no file. */
      readonly duplicate?: { readonly ok: boolean; readonly text: string };
    }
  | { readonly name: string; readonly status: "skipped"; readonly reason: string }
  | { readonly name: string; readonly status: "no answer"; readonly version?: string; readonly reason: string };

/** A compiled file as somebody would look for it: from the home directory, or in the repository. */
function shown({ expectation: { scope, path } }: Judgement): string {
  return scope === "machine" ? `~/${path}` : path;
}

function lines(outcome: Outcome): string[] {
  if (outcome.status === "skipped") return [`${outcome.name}: skipped, ${outcome.reason}`];
  if (outcome.status === "no answer") {
    const version = outcome.version === undefined ? "" : ` (${outcome.version})`;
    return [`${outcome.name}${version}: FAILED, no answer: ${outcome.reason}`];
  }
  return [
    `${outcome.name} (${outcome.version})`,
    ...outcome.judgements.map((judgement) => {
      const { expectation: { scope, kind }, loaded, reason, unanswered } = judgement;
      const what = `${scope} ${kind}`.padEnd(20);
      const line = `  ${loaded ? "loaded" : "FAILED"}  ${what} ${shown(judgement)}`;
      if (unanswered !== undefined) return `${line}: no answer, ${unanswered}`;
      return loaded ? line : `${line}: not loaded${reason === undefined ? "" : `, the CLI says: ${reason}`}`;
    }),
    outcome.duplicate === undefined
      ? "  not asked: which copy of the same skill in both targets wins, its listing names no file"
      : `  ${outcome.duplicate.ok ? "loaded" : "FAILED"}  same skill in both targets: ${outcome.duplicate.text}`,
  ];
}

function failures(outcome: Outcome): number {
  if (outcome.status === "skipped") return 0;
  if (outcome.status === "no answer") return 1;
  return outcome.judgements.filter(({ loaded }) => !loaded).length + (outcome.duplicate?.ok === false ? 1 : 0);
}

export function exitCode(outcomes: readonly Outcome[]): number {
  const asked = outcomes.some(({ status }) => status !== "skipped");
  return asked && outcomes.every((outcome) => failures(outcome) === 0) ? 0 : 1;
}

export function report(outcomes: readonly Outcome[]): string {
  const failed = outcomes.reduce((sum, outcome) => sum + failures(outcome), 0);
  const skipped = outcomes.filter(({ status }) => status === "skipped").length;
  const asked = outcomes.length - skipped;
  const summary =
    asked === 0
      ? "No CLI was asked, so nothing was verified."
      : `${asked} asked, ${skipped} skipped, ${failed} failed.`;
  return [...outcomes.map((outcome) => lines(outcome).join("\n")), summary].join("\n\n");
}
