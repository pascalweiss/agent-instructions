import type { Copies, Expectation, Provider } from "./outputs.ts";
import type { Workspace } from "./processes.ts";

/** What a run showed about one compiled file. */
export interface Judgement {
  readonly expectation: Expectation;
  readonly loaded: boolean;
  /** Why it was not loaded, where the CLI says so itself. */
  readonly reason?: string;
  /** Set where the CLI gave no usable answer about this one file; it then counts as failed. */
  readonly unanswered?: string;
}

/** How one CLI is asked. Everything is read from the CLI's answer, never from its model. */
export interface ProviderProbe {
  readonly provider: Provider;
  /** The executable's name on the PATH. */
  readonly command: string;
  /** Variables every run of this CLI gets on top of the clean environment. */
  readonly environment: Readonly<Record<string, string>>;
  /** What has to be in a home before the first run, for a home like a workstation's. */
  readonly prepare?: (workspace: Workspace) => void;
  readonly ask: (
    command: string,
    workspace: Workspace,
    expectations: readonly Expectation[],
  ) => Promise<Judgement[]>;
  /** One run's answer about the duplicate skill, or absent where the CLI names no file. */
  readonly askDuplicate?: (command: string, workspace: Workspace) => Promise<Copies>;
}
