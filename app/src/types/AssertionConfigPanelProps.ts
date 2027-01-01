import type { AssertionEvaluation } from "@shared/types/AssertionEvaluation";
import type { NodeModalAssertionConfig } from "./NodeModalAssertionConfig";
import type { NodeModalAssertionTabKey } from "./NodeModalAssertionTabKey";

export interface AssertionConfigPanelProps {
  initialConfig: Partial<NodeModalAssertionConfig>;
  workingDataRef: React.MutableRefObject<Record<string, unknown>>;
  activeTab?: NodeModalAssertionTabKey;
  /** The node's last rule evaluations, before matching them to the current rules. */
  evaluations?: readonly AssertionEvaluation[];
  /** The node's last result object: what its compared config is keyed by. */
  result?: unknown;
  /** Another step's result from the run on the canvas. */
  getNodeOutput?: ((nodeId: string) => unknown) | undefined;
  /** Open the checked step with its answer. */
  onShowInAnswer?: ((nodeId: string) => void) | undefined;
  /** A step's name, for Show in answer's hint. */
  getNodeLabel?: ((nodeId: string) => string | undefined) | undefined;
}
