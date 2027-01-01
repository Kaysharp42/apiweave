import type { FooterRunPhase } from "./FooterRunPhase";

/** The latest run of one workflow, as the status bar can report it. */
export interface FooterRunState {
  readonly runId: string;
  readonly phase: FooterRunPhase;
  /** The run's wall-clock duration, once the finished record has been read. */
  readonly durationMs: number | null;
  /** How many steps this run skipped because they were not connected to Start. */
  readonly leftOutSteps: number;
}
