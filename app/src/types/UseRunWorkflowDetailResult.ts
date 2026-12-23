import type { RunWorkflowDetail } from "@shared/types/RunWorkflowDetail";

/** `useRunWorkflowDetail`'s answer: one workflow's on-demand detail as it loads and refreshes. */
export interface UseRunWorkflowDetailResult {
  readonly detail: RunWorkflowDetail | null;
  /** True until the first answer for this workspace, workflow and environment arrives. */
  readonly isLoading: boolean;
  readonly error: string | null;
  readonly reload: () => void;
}
