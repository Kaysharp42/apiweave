import type { RunResult } from "@shared/types/RunResult";
import type { NodeStatus } from "./NodeStatus";
import type { AssertionItem } from "./AssertionItem";

export interface AssertionNodeData {
  label?: string;
  executionStatus?: NodeStatus;
  config?: {
    assertions?: AssertionItem[];
  };
  /**
   * The runner's result for this node, painted when the run finishes. An
   * assertion node carries one evaluation per configured rule, which is the
   * same shape the node modal and the run output read.
   */
  executionResult?: Pick<RunResult, "assertions">;
  invalid?: boolean;
}
