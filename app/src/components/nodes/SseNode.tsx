import { memo, useMemo } from "react";
import { Radio } from "lucide-react";
import { BaseNode } from "../atoms/flow/BaseNode";
import { NodeChip } from "../atoms/flow/NodeChip";
import { STREAM_NODE_HANDLES } from "../atoms/flow/StreamOutputHandle";
import { NODE_KIND_NAMES } from "../../constants/NodeKinds";
import { formatCount, formatDuration, formatStreamRestLine } from "../../utils/formatNodeMetrics";
import type { NodeMetric } from "../../types/NodeMetric";
import type { NodeRunLine } from "../../types/NodeRunLine";
import type { SseNodeProps } from "../../types/SseNodeProps";

// fallow-ignore-next-line complexity -- this presentational node derives labels and optional display slots directly from stream configuration; moving those branches to helpers would not simplify the rendered contract.
function SseNode({ id, data, selected }: SseNodeProps) {
  const maxEvents = data.config?.maxEvents ?? 1;
  const eventType = data.config?.eventType;
  const finishRuleCount = data.config?.finishConditions?.length ?? 0;
  const eventCount = data.executionResult?.body?.eventCount;
  const error = data.executionResult?.error;
  const status = data.executionStatus ?? "idle";
  const icon = useMemo(() => <Radio className="h-4 w-4" />, []);

  // A failed stream must say so and give the reason, as the HTTP node does.
  // The runner writes the cause to `executionResult.error`; without this the
  // strip falls back to the idle rest line ("collect 3 events").
  const resultSummary: NodeRunLine | undefined = error
    ? { operation: "failed", argument: error }
    : eventCount === undefined
      ? undefined
      : { operation: formatCount(eventCount, "event"), figure: true };

  // The count is the result line now; repeating it here printed "3 · 1.8s".
  // A stream that failed before it opened records 0ms, which would read as a
  // measurement of a connection that never existed.
  const durationMs = data.executionResult?.duration;
  const duration =
    status === "error" && durationMs === 0 ? null : formatDuration(durationMs);
  const metrics: NodeMetric[] = duration
    ? [{ label: "duration", value: duration }]
    : [];

  return (
    <BaseNode
      title={data.label ?? NODE_KIND_NAMES.sse}
      icon={icon}
      status={status}
      selected={selected ?? false}
      nodeId={id}
      {...STREAM_NODE_HANDLES}
      collapsible={false}
      typeChip={<NodeChip>SSE</NodeChip>}
      restLine={formatStreamRestLine(finishRuleCount, maxEvents, "event")}
      activityLine={{ operation: "listening", ...(eventType ? { argument: eventType } : {}) }}
      {...(resultSummary && { resultSummary })}
      metrics={metrics}
      progress={status === "running" ? "indeterminate" : null}
      className="min-w-node-compact"
    />
  );
}

export default memo(SseNode);
