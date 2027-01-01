import type { FooterRunPhase } from "./FooterRunPhase";

/** What the status bar says about the active workflow tab's latest run. */
export interface FooterStatus {
  readonly phase: FooterRunPhase;
  readonly label: string;
  /** How many steps the finished run skipped because they were not connected to Start. */
  readonly leftOutSteps: number;
}
