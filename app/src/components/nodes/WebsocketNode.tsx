import { memo, useMemo } from "react";
import { Cable } from "lucide-react";
import { BaseNode } from "../atoms/flow/BaseNode";
import { NodeChip } from "../atoms/flow/NodeChip";
import { STREAM_NODE_HANDLES } from "../atoms/flow/StreamOutputHandle";
import { NODE_KIND_NAMES } from "../../constants/NodeKinds";
import { formatCount, formatDuration, formatStreamRestLine } from "../../utils/formatNodeMetrics";
import type { NodeMetric } from "../../types/NodeMetric";
import type { NodeRunLine } from "../../types/NodeRunLine";
import type { WebsocketNodeProps } from "../../types/WebsocketNodeProps";

// fallow-ignore-next-line complexity -- this presentational node derives labels and optional display slots directly from stream configuration; moving those branches to helpers would not simplify the rendered contract.
function WebsocketNode({ id, data, selected }: WebsocketNodeProps) {
  const maxMessages = data.config?.maxMessages ?? 1;
  const finishRuleCount = data.config?.finishConditions?.length ?? 0;
  const messageCount = data.executionResult?.body?.messageCount;
  const error = data.executionResult?.error;
  const status = data.executionStatus ?? "idle";
  const icon = useMemo(() => <Cable className="h-4 w-4" />, []);

  // Same failure gap as SSE: the runner's cause lives in `error`, and a
  // finished socket that ignores it reads as an idle "collect 5 messages".
  const resultSummary: NodeRunLine | undefined = error
    ? { operation: "failed", argument: error }
    : messageCount === undefined
      ? undefined
      : { operation: formatCount(messageCount, "message"), figure: true };

  // The count leads the result line; the metrics row carries only the duration.
  // A socket that never opened records 0ms, which would read as a measurement
  // of a connection that never existed.
  const durationMs = data.executionResult?.duration;
  const duration =
    status === "error" && durationMs === 0 ? null : formatDuration(durationMs);
  const metrics: NodeMetric[] = duration
    ? [{ label: "duration", value: duration }]
    : [];

  return (
    <BaseNode
      title={data.label ?? NODE_KIND_NAMES.websocket}
      icon={icon}
      status={status}
      selected={selected ?? false}
      nodeId={id}
      {...STREAM_NODE_HANDLES}
      collapsible={false}
      typeChip={<NodeChip>WS</NodeChip>}
      restLine={formatStreamRestLine(finishRuleCount, maxMessages, "message")}
      activityLine={{ operation: "listening" }}
      {...(resultSummary && { resultSummary })}
      metrics={metrics}
      progress={status === "running" ? "indeterminate" : null}
      className="min-w-node-compact"
    />
  );
}

export default memo(WebsocketNode);
