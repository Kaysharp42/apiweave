import type { MutableRefObject } from "react";
import { Card } from "../molecules/Card";
import { EmptyState } from "../molecules/EmptyState";
import { nodeKindName } from "../../constants/NodeKinds";
import { assertionEvaluations } from "../../utils/assertionEvaluations";
import { AssertionConfigPanel } from "./AssertionConfigPanel";
import { BrowserConfigPanel } from "./BrowserConfigPanel";
import { DelayConfigPanel } from "./DelayConfigPanel";
import { GrpcConfigPanel } from "./GrpcConfigPanel";
import { HTTPRequestConfigPanel } from "./HTTPRequestConfigPanel";
import { MergeConfigPanel } from "./MergeConfigPanel";
import { SseConfigPanel } from "./SseConfigPanel";
import { WebsocketConfigPanel } from "./WebsocketConfigPanel";
import { WorkflowCallConfigPanel } from "./WorkflowCallConfigPanel";
import type {
  NodeEditorTabs,
  NodeModalAssertionConfig,
  NodeModalDelayConfig,
  NodeModalGrpcConfig,
  NodeModalHTTPRequestConfig,
  NodeModalMergeConfig,
  NodeModalNode,
  NodeModalSseConfig,
  NodeModalWebsocketConfig,
  NodeModalWorkflowCallConfig,
} from "../../types";

// `node.data.config || {}` would otherwise mint a new object every render for
// a config-less node, which HTTPRequestConfigPanel's initialConfig-keyed sync
// effect reads as "a different node opened" on every keystroke.
const EMPTY_CONFIG: Record<string, never> = {};

/** The form for a node's kind, in the tab the editor is on. */
export function NodeConfigPanel({
  node,
  workingDataRef,
  tabs,
  httpConfig,
  onHttpConfigChange,
  onDraftChange,
  workspaceId,
  currentWorkflowId,
  getNodeOutput,
  onShowInAnswer,
  getNodeLabel,
}: {
  node: NodeModalNode;
  workingDataRef: MutableRefObject<Record<string, unknown>>;
  tabs: NodeEditorTabs;
  httpConfig: NodeModalHTTPRequestConfig;
  onHttpConfigChange: (config: NodeModalHTTPRequestConfig) => void;
  onDraftChange: () => void;
  workspaceId: string;
  currentWorkflowId: string;
  getNodeOutput?: ((nodeId: string) => unknown) | undefined;
  onShowInAnswer?: ((nodeId: string) => void) | undefined;
  getNodeLabel?: ((nodeId: string) => string | undefined) | undefined;
}) {
  const config = node.data.config || EMPTY_CONFIG;

  switch (node.type) {
    case "http-request":
      return (
        <HTTPRequestConfigPanel
          initialConfig={config as NodeModalHTTPRequestConfig}
          workingDataRef={workingDataRef}
          activeTab={tabs["http-request"]}
          config={httpConfig}
          onConfigChange={onHttpConfigChange}
          lastResult={
            (node.data.executionResult as Record<string, unknown> | null) ||
            null
          }
        />
      );
    case "sse":
      return (
        <SseConfigPanel
          initialConfig={config as Partial<NodeModalSseConfig>}
          workingDataRef={workingDataRef}
          activeTab={tabs.sse}
        />
      );
    case "websocket":
      return (
        <WebsocketConfigPanel
          initialConfig={config as Partial<NodeModalWebsocketConfig>}
          workingDataRef={workingDataRef}
          activeTab={tabs.websocket}
        />
      );
    case "grpc":
      return (
        <GrpcConfigPanel
          initialConfig={config as Partial<NodeModalGrpcConfig>}
          workingDataRef={workingDataRef}
          activeTab={tabs.grpc}
        />
      );
    case "browser":
      return (
        <BrowserConfigPanel
          initialConfig={config}
          workingDataRef={workingDataRef}
          activeTab={tabs.browser}
        />
      );
    case "assertion":
      return (
        <AssertionConfigPanel
          initialConfig={config as Partial<NodeModalAssertionConfig>}
          workingDataRef={workingDataRef}
          activeTab={tabs.assertion}
          onDraftChange={onDraftChange}
          evaluations={assertionEvaluations(node.data.executionResult)}
          result={node.data.executionResult}
          getNodeOutput={getNodeOutput}
          onShowInAnswer={onShowInAnswer}
          getNodeLabel={getNodeLabel}
        />
      );
    case "delay":
      return (
        <DelayConfigPanel
          initialConfig={config as Partial<NodeModalDelayConfig>}
          workingDataRef={workingDataRef}
          activeTab={tabs.delay}
          onDraftChange={onDraftChange}
        />
      );
    case "merge":
      return (
        <MergeConfigPanel
          initialConfig={config as Partial<NodeModalMergeConfig>}
          workingDataRef={workingDataRef}
          activeTab={tabs.merge}
          onDraftChange={onDraftChange}
        />
      );
    case "workflow":
      return (
        <WorkflowCallConfigPanel
          initialConfig={config as Partial<NodeModalWorkflowCallConfig>}
          workingDataRef={workingDataRef}
          workspaceId={workspaceId}
          currentWorkflowId={currentWorkflowId}
          onDraftChange={onDraftChange}
        />
      );
    case "start":
    case "end":
      return (
        <Card headingLevel={3} flush>
          <EmptyState
            title="No configuration needed"
            description={`${nodeKindName(node.type)} nodes have nothing to configure.`}
            className="py-6"
          />
        </Card>
      );
  }
}
