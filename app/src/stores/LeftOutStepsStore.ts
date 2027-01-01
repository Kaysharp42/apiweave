import { create } from "zustand";
import type { LeftOutStep } from "@shared/analysis/left_out_steps";

export interface LeftOutStepsQuestion {
  readonly steps: readonly LeftOutStep[];
  /** Set only when there is one clear place to wire the step in. */
  readonly onConnect: (() => void) | null;
  readonly onShow: () => void;
  readonly onRunAnyway: () => void;
}

interface LeftOutStepsState {
  shown: LeftOutStepsQuestion | null;
  show: (question: LeftOutStepsQuestion) => void;
  close: () => void;
}

/**
 * The one "nothing will be sent" question for a run whose steps are all
 * disconnected from Start. A second Run replaces the first question rather
 * than stacking a dialog on it.
 */
const useLeftOutStepsStore = create<LeftOutStepsState>()((set) => ({
  shown: null,
  show: (question) => set({ shown: question }),
  close: () => set({ shown: null }),
}));

export default useLeftOutStepsStore;
