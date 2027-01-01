import type { AssertionEvaluation } from "@shared/types/AssertionEvaluation";
import type { AssertionItem } from "./AssertionItem";

export interface AssertionRulesEditorProps {
  rules: AssertionItem[];
  onChange: (rules: AssertionItem[]) => void;
  /** What the `prev` source reads: the upstream result for an Assertion node, the request's own response for Retry until. */
  responseLabel?: string;
  /** The rule evaluations of the run on screen, already matched to these rules. */
  evaluations?: readonly AssertionEvaluation[];
  /** What a failed rule compared, in words; undefined when there is nothing to say. */
  failureSentenceFor?: ((evaluation: AssertionEvaluation) => string | undefined) | undefined;
  /** Opens the checked step with its answer. */
  onShowInAnswer?: ((nodeId: string, path: string) => void) | undefined;
}
