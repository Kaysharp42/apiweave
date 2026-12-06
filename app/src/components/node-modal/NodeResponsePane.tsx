import { assertionEvaluations } from "../../utils/assertionEvaluations";
import { readSnapshotActual } from "../../utils/snapshotActual";
import { BrowserOutputPanel } from "./BrowserOutputPanel";
import { HttpRequestOutputPanel } from "./HttpRequestOutputPanel";
import { NodeOutputPanel } from "./NodeOutputPanel";
import { SnapshotReview } from "./SnapshotReview";
import type {
  BrowserOutputPanelProps,
  NodeModalHTTPRequestConfig,
  NodeModalNode,
} from "../../types";

/** An Assertion node's rules, each against the value it read: accept that value as the new expectation. */
function AssertionReview({
  node,
  getNodeOutput,
}: {
  node: NodeModalNode;
  getNodeOutput: (nodeId: string) => unknown;
}) {
  return (
    <SnapshotReview
      nodeId={node.id}
      assertions={assertionEvaluations(node.data.executionResult)}
      // An Assertion node's rule read another node's result: accept that value.
      readActual={(rule) =>
        rule.sourceNodeId === null
          ? undefined
          : readSnapshotActual(getNodeOutput(rule.sourceNodeId), rule)
      }
      showDifferences
    />
  );
}

/** The canvas stores a node's result loosely; the browser pane reads its own shape, so confirm it is a record first. */
function browserOutputOf(node: NodeModalNode): BrowserOutputPanelProps["output"] {
  const result = node.data.executionResult;
  return typeof result === "object" && result !== null
    ? (result as BrowserOutputPanelProps["output"])
    : null;
}

/** The pane beside the form: the node's last result, shaped for its kind. */
export function NodeResponsePane({
  node,
  httpConfig,
  onAddExtractor,
  onRemoveExtractor,
  workspaceId,
  getNodeOutput,
}: {
  node: NodeModalNode;
  httpConfig: NodeModalHTTPRequestConfig;
  onAddExtractor: (variableName: string, responsePath: string) => void;
  onRemoveExtractor: (variableName: string) => void;
  workspaceId: string;
  getNodeOutput: (nodeId: string) => unknown;
}) {
  if (node.type === "http-request") {
    return (
      <HttpRequestOutputPanel
        node={node}
        initialConfig={httpConfig}
        output={
          (node.data.executionResult as Record<string, unknown> | null) || null
        }
        extractors={httpConfig.extractors ?? {}}
        onAddExtractor={onAddExtractor}
        onRemoveExtractor={onRemoveExtractor}
      />
    );
  }
  if (node.type === "browser") {
    return (
      <BrowserOutputPanel
        output={browserOutputOf(node)}
        executionStatus={node.data.executionStatus}
        workspaceId={workspaceId}
      />
    );
  }
  return (
    <NodeOutputPanel
      output={node.data.executionResult ?? null}
      executionStatus={node.data.executionStatus}
      {...(node.type === "assertion"
        ? {
            review: (
              <AssertionReview node={node} getNodeOutput={getNodeOutput} />
            ),
          }
        : {})}
    />
  );
}
