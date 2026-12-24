import type { AgentAtWork } from "@shared/types/AgentAtWork";

/** What is asked before the user leaves a branch an agent is working on. */
export interface LeaveBranchQuestion {
  readonly work: AgentAtWork;
  /** The branch the agent is working on. */
  readonly branch: string;
  /** The branch that would be opened. */
  readonly target: string;
  /** `target` is opened by merging into it. */
  readonly merging: boolean;
  /** `branch` is deleted afterwards, so nobody can go back to it. */
  readonly deleting: boolean;
}
