import { memo, useEffect, useMemo } from "react";
import { useUpdateNodeInternals } from "@xyflow/react";
import { Waypoints } from "lucide-react";
import { BaseNode } from "../atoms/flow/BaseNode";
import { NodeChip } from "../atoms/flow/NodeChip";
import { STREAM_NODE_HANDLES } from "../atoms/flow/StreamOutputHandle";
import { NODE_KIND_NAMES } from "../../constants/NodeKinds";
import { formatDuration } from "../../utils/formatNodeMetrics";
import type { BaseNodeProps } from "../../types/BaseNodeProps";
import type { GrpcCallType } from "../../types/GrpcCallType";
import type { GrpcNodeProps } from "../../types/GrpcNodeProps";

/**
 * A server-streaming call's `ready` and `complete` outputs, or a single unnamed
 * output for any other call type.
 */
function useGrpcHandles(
  id: string,
  callType: GrpcCallType | undefined,
): Pick<BaseNodeProps, "handleLeft" | "handleRight" | "extraHandles"> {
  const streaming = callType === "server-streaming";
  // ReactFlow measures a node's sockets once and draws edges against that
  // measurement. Switching the call type swaps one unnamed output for `ready`
  // and `complete` (or back), so the node is re-measured, or an edge rewired to
  // a new socket stays undrawn until the workflow is reopened.
  const updateNodeInternals = useUpdateNodeInternals();
  useEffect(() => {
    updateNodeInternals(id);
  }, [id, streaming, updateNodeInternals]);
  return streaming ? STREAM_NODE_HANDLES : { handleLeft: { type: "target" }, handleRight: { type: "source" } };
}

// A handshake that failed before it connected records no elapsed time (0),
// and "0ms" reads as a measurement of a call that never ran. A real 0 on a
// successful call is still a measurement.
function durationLabel(status: string, durationMs: number | undefined) {
  return status === "error" && durationMs === 0
    ? null
    : formatDuration(durationMs);
}

function callLabel(service: string | undefined, method: string | undefined) {
  return service && method
    ? `${service.split(".").at(-1)}/${method}`
    : "no method chosen";
}

// A failed call reports the runner's cause. Without it the strip fell back to
// the rest line ("Orders/Watch"), so a failed stream looked idle.
function resultSummaryOf(error: string | undefined, grpcStatus: string | undefined) {
  if (error) return { operation: "failed", argument: error };
  return grpcStatus === undefined
    ? undefined
    : { operation: "returned", argument: grpcStatus };
}

function GrpcNode({ id, data, selected }: GrpcNodeProps) {
  const { target, service, method, callType } = data.config ?? {};
  const handles = useGrpcHandles(id, callType);
  const status = data.executionStatus ?? "idle";
  const duration = durationLabel(status, data.executionResult?.duration);
  const icon = useMemo(() => <Waypoints className="h-4 w-4" />, []);
  const call = callLabel(service, method);
  const resultSummary = resultSummaryOf(
    data.executionResult?.error,
    data.executionResult?.response?.status,
  );

  return (
    <BaseNode
      title={data.label ?? NODE_KIND_NAMES.grpc}
      icon={icon}
      status={status}
      selected={selected ?? false}
      nodeId={id}
      editable
      {...handles}
      collapsible={false}
      typeChip={<NodeChip>gRPC</NodeChip>}
      restLine={{ operation: call, ...(target ? { argument: target } : {}) }}
      activityLine={{ operation: "calling", argument: call }}
      {...(resultSummary && { resultSummary })}
      // N4: the status is the result line ("returned OK", or the failure that
      // names it), and "expects OK" is configuration, not a measurement. The
      // row carries the duration alone, and is absent when there is none.
      metrics={duration ? [{ label: "duration", value: duration }] : []}
      progress={status === "running" ? "indeterminate" : null}
      className="min-w-node-compact"
    />
  );
}

export default memo(GrpcNode);
