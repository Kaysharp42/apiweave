import type { LeftOutStep } from "@shared/analysis/left_out_steps";

export interface LeftOutStepsQuestion {
  readonly steps: readonly LeftOutStep[];
  /** Set only when there is one clear place to wire the step in. */
  readonly onConnect: (() => void) | null;
  readonly onShow: () => void;
  readonly onRunAnyway: () => void;
}
