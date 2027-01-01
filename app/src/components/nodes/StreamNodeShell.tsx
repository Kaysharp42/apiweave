import { useMemo } from "react";
import type { LucideIcon } from "lucide-react";
import { BaseNode } from "../atoms/flow/BaseNode";
import { NodeChip } from "../atoms/flow/NodeChip";
import { STREAM_NODE_HANDLES } from "../atoms/flow/StreamOutputHandle";
import {
  formatCount,
  formatDuration,
  formatStreamRestLine,
} from "../../utils/formatNodeMetrics";
import type { NodeMetric } from "../../types/NodeMetric";
import type { NodeRunLine } from "../../types/NodeRunLine";
import type { NodeStatus } from "../../types/NodeStatus";

/** What one stream protocol calls things: its node chrome, what it receives, and where its data keeps the numbers. */
interface StreamKind {
  title: string;
  Icon: LucideIcon;
  chip: string;
  /** What the stream receives, singular: "event" or "message". */
  noun: string;
  /** The config field holding how many to collect. */
  limitKey: string;
  /** The result body field holding how many arrived. */
  countKey: string;
  /** The config field the activity line names, if the protocol has one. */
  activityKey?: string;
}

interface StreamNodeData {
  label?: string;
  executionStatus?: NodeStatus;
  executionResult?: {
    body?: Record<string, number | undefined>;
    duration?: number;
    error?: string;
  };
  config?: { finishConditions?: readonly unknown[] } & Record<string, unknown>;
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === "number" ? value : fallback;
}

/** What the run left on a stream node: the runner's failure, else the received count. */
function streamResultSummary(
  result: StreamNodeData["executionResult"],
  kind: StreamKind,
): NodeRunLine | undefined {
  // A failed stream must say so and give the reason, as the HTTP node does.
  // The runner writes the cause to `executionResult.error`; without this the
  // strip falls back to the idle rest line ("collect 3 events").
  if (result?.error) return { operation: "failed", argument: result.error };
  const count = result?.body?.[kind.countKey];
  if (count === undefined) return undefined;
  return { operation: formatCount(count, kind.noun), figure: true };
}

/** The metrics row of a stream node: only the duration, since the count leads the result line. */
function streamMetrics(
  status: NodeStatus,
  durationMs: number | undefined,
): NodeMetric[] {
  // A stream that failed before it opened records 0ms, which would read as a
  // measurement of a connection that never existed.
  const duration =
    status === "error" && durationMs === 0 ? null : formatDuration(durationMs);
  return duration ? [{ label: "duration", value: duration }] : [];
}

function streamActivityLine(
  config: StreamNodeData["config"],
  kind: StreamKind,
): NodeRunLine {
  const argument =
    kind.activityKey === undefined ? undefined : config?.[kind.activityKey];
  return {
    operation: "listening",
    ...(argument && typeof argument === "string" ? { argument } : {}),
  };
}

/** The node every stream protocol (SSE, WebSocket) draws: the same strips and handles, a different noun. */
export function StreamNodeShell({
  id,
  data,
  selected,
  kind,
}: {
  id: string;
  data: StreamNodeData;
  selected?: boolean | undefined;
  kind: StreamKind;
}) {
  const { Icon } = kind;
  const icon = useMemo(() => <Icon className="h-4 w-4" />, [Icon]);
  const status = data.executionStatus ?? "idle";
  const resultSummary = streamResultSummary(data.executionResult, kind);
  return (
    <BaseNode
      title={data.label ?? kind.title}
      icon={icon}
      status={status}
      selected={selected ?? false}
      nodeId={id}
      editable
      {...STREAM_NODE_HANDLES}
      collapsible={false}
      typeChip={<NodeChip>{kind.chip}</NodeChip>}
      restLine={formatStreamRestLine(
        data.config?.finishConditions?.length ?? 0,
        numberOr(data.config?.[kind.limitKey], 1),
        kind.noun,
      )}
      activityLine={streamActivityLine(data.config, kind)}
      {...(resultSummary && { resultSummary })}
      metrics={streamMetrics(status, data.executionResult?.duration)}
      progress={status === "running" ? "indeterminate" : null}
      className="min-w-node-compact"
    />
  );
}
