import type { ReactNode } from "react";
import {
  CheckCircle2,
  GitMerge,
  Timer,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import { Badge } from "../atoms/Badge";
import { Tooltip } from "../atoms/Tooltip";
import { useCallWorkflowTargetName } from "../../hooks/useCallWorkflowTargetName";
import { MERGE_STRATEGY_NAMES } from "../../constants/MergeStrategyNames";
import type {
  NodeModalAssertionConfig,
  NodeModalDelayConfig,
  NodeModalMergeConfig,
  NodeModalNodeType,
  NodeModalWorkflowCallConfig,
} from "../../types";

function formatDelayBadge(duration: number | undefined): string {
  const safeDuration = duration ?? 1000;
  if (safeDuration < 1000) return `~${safeDuration}ms`;
  const seconds = safeDuration / 1000;
  return `~${Number.isInteger(seconds) ? seconds.toFixed(0) : seconds.toFixed(1)}s`;
}

function formatRuleCount(count: number): string {
  return `${count} ${count === 1 ? "rule" : "rules"}`;
}

/**
 * The draft Call workflow node's target, named the way the canvas card names
 * it. Same states as the card's rest line; the modal's chips are sentence
 * case, so its two placeholder states are capitalised here.
 */
export function useWorkflowTargetLabel(
  nodeType: NodeModalNodeType,
  workspaceId: string,
  draftConfig: Record<string, unknown>,
): string {
  const { targetWorkflowId = null, targetWorkflowName } =
    draftConfig as Partial<NodeModalWorkflowCallConfig>;
  const isCall = nodeType === "workflow";
  const targetName = useCallWorkflowTargetName(
    workspaceId,
    isCall ? targetWorkflowId : null,
    isCall ? targetWorkflowName : null,
  );
  if (targetName) return targetName;
  if (!isCall || targetWorkflowId === null) return "No target";
  return targetName === undefined
    ? "Loading target workflow"
    : "Target workflow unavailable";
}

/** Each kind's badge: its tooltip, glyph and text. */
const FACTS: Partial<
  Record<
    NodeModalNodeType,
    (
      config: Record<string, unknown>,
      targetLabel: string,
    ) => { tooltip: string; Icon: LucideIcon; text: string }
  >
> = {
  assertion: (config) => ({
    tooltip: "Number of assertion rules configured for this node.",
    Icon: CheckCircle2,
    text: formatRuleCount(
      (config as Partial<NodeModalAssertionConfig>).assertions?.length ?? 0,
    ),
  }),
  delay: (config) => ({
    tooltip: "Configured pause duration before the workflow continues.",
    Icon: Timer,
    text: formatDelayBadge((config as Partial<NodeModalDelayConfig>).duration),
  }),
  merge: (config) => ({
    tooltip: "Merge strategy used to synchronize incoming branches.",
    Icon: GitMerge,
    text: MERGE_STRATEGY_NAMES[
      (config as Partial<NodeModalMergeConfig>).mergeStrategy ?? "all"
    ],
  }),
  workflow: (_config, targetLabel) => ({
    tooltip: "The workflow this node runs as a single step.",
    Icon: Workflow,
    text: targetLabel,
  }),
};

/**
 * The editor's one-fact chip for a node kind, read from the draft (a panel
 * writes there and its facts must follow without a save). Kinds whose header
 * has no fact to report (SSE, WebSocket, gRPC, Browser, Start, End) get null:
 * the tabs sit under the title bar instead of behind an empty band.
 */
export function renderTypeBar(
  nodeType: NodeModalNodeType,
  draftConfig: Record<string, unknown>,
  targetLabel: string,
): ReactNode {
  const fact = FACTS[nodeType]?.(draftConfig, targetLabel);
  if (!fact) return null;
  return (
    <Tooltip content={fact.tooltip}>
      <Badge variant="secondary" size="sm">
        <fact.Icon className="h-3 w-3" />
        {fact.text}
      </Badge>
    </Tooltip>
  );
}
