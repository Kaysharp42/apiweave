import { memo, useEffect, useMemo, useState } from "react";
import {
  Workflow,
  CheckCircle,
  XCircle,
  Circle,
  ArrowRightLeft,
  ExternalLink,
} from "lucide-react";
import { BaseNode } from "../atoms/flow/BaseNode";
import { Button } from "../atoms/Button";
import { NodeChip } from "../atoms/flow/NodeChip";
import { OpenNodeEditorButton } from "../atoms/flow/OpenNodeEditorButton";
import { NODE_KIND_NAMES } from "../../constants/NodeKinds";
import useSidebarStore from "../../stores/SidebarStore";
import useCanvasStore from "../../stores/CanvasStore";
import useTabStore from "../../stores/TabStore";
import { apiweave } from "../../utils/apiweaveClient";
import type { WorkflowCallNodeProps } from "../../types/WorkflowCallNodeProps";
import type { NodeRunLine } from "../../types/NodeRunLine";

type CallResult = NonNullable<WorkflowCallNodeProps["data"]["result"]>;
type SubWorkflow = NonNullable<CallResult["subWorkflow"]>;

/**
 * Open the callee in a tab and show the run this call produced.
 *
 * The request is parked on the canvas store *before* the tab switch: the
 * target canvas mounts fresh on activation and reads it there. Clearing it
 * again on a failed lookup keeps a stale request from opening History the
 * next time that workflow is opened by hand.
 */
async function openSubWorkflowRun(
  workspaceId: string,
  workflowId: string,
  runId: string,
): Promise<void> {
  useCanvasStore.getState().openWorkflowHistory(workflowId, runId);
  try {
    useTabStore.getState().openTab(await apiweave.workflows.get(workspaceId, workflowId));
  } catch {
    useCanvasStore.getState().clearPendingHistory();
  }
}

function iterationRunId(iteration: { runId?: string | undefined }): string {
  return iteration.runId ?? "";
}

/** `1 node`, `12 nodes`. */
function countOf(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

interface SubWorkflowSummaryProps {
  result: CallResult;
  workspaceId: string | null | undefined;
}

/**
 * What the sub-workflow run reported, shown in the expanded body.
 *
 * Its own component so the node function stays a description of the node and
 * not a rendering of the run: every branch below was previously counted
 * against `CallWorkflowNode`'s complexity budget.
 */
const SubWorkflowSummary = ({
  result,
  workspaceId,
}: SubWorkflowSummaryProps) => {
  const subWorkflow = result.subWorkflow;
  if (!subWorkflow) return null;
  // Pre-fix runs (and harness runs, which persist nothing) carry no child run.
  const subRunId = subWorkflow.runId;
  const forEach = subWorkflow.forEach;
  // The run strip above already reports the counts ("12 nodes · 1 failed").
  // On a failure the expanded body only adds the reason; repeating the counts
  // here said the same thing twice.
  const showCounts = result.error === undefined;

  return (
    <div className="rounded-node-ctl bg-well p-2 text-xs shadow-inset">
      <div className="flex items-center gap-1.5 font-medium text-text-primary">
        {subWorkflow.status === "passed" ? (
          <CheckCircle
            className="w-4 h-4 shrink-0 text-status-success"
            aria-hidden="true"
          />
        ) : (
          <XCircle
            className="w-4 h-4 shrink-0 text-status-error"
            aria-hidden="true"
          />
        )}
        <span>{result.error ?? result.message}</span>
      </div>
      {forEach ? (
        <ForEachSummary
          subWorkflow={subWorkflow}
          workspaceId={workspaceId}
          showCounts={showCounts}
        />
      ) : (
        <>
          {showCounts && (
            <div className="text-text-secondary">
              {countOf(subWorkflow.nodeCount, "node")}
              {subWorkflow.failedNodeCount > 0 &&
                `, ${subWorkflow.failedNodeCount} failed`}
            </div>
          )}
          {subWorkflow.outputVariableNames.length > 0 && (
            <div className="mt-1 text-(--aw-node-text-muted)">
              Mapped: {subWorkflow.outputVariableNames.join(", ")}
            </div>
          )}
          {subRunId && workspaceId && (
            <Button
              variant="ghost"
              size="xs"
              icon={<ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />}
              className="nodrag mt-2"
              onClick={() =>
                void openSubWorkflowRun(
                  workspaceId,
                  subWorkflow.workflowId,
                  subRunId,
                )
              }
            >
              Open this run in the target workflow
            </Button>
          )}
        </>
      )}
    </div>
  );
};

/**
 * The per-iteration list a for-each call produced. Each row names the item and
 * links to that iteration's child run, so a single failure is one click away.
 */
const ForEachSummary = ({
  subWorkflow,
  workspaceId,
  showCounts,
}: {
  subWorkflow: SubWorkflow;
  workspaceId: string | null | undefined;
  showCounts: boolean;
}) => {
  const forEach = subWorkflow.forEach;
  if (!forEach) return null;

  return (
    <div className="mt-1 space-y-1">
      {showCounts && (
        <div className="text-text-secondary">
          {countOf(forEach.itemCount, "item")}
          {forEach.failedCount > 0 && `, ${forEach.failedCount} failed`}
        </div>
      )}
      {subWorkflow.outputVariableNames.length > 0 && (
        <div className="text-(--aw-node-text-muted)">
          Mapped: {subWorkflow.outputVariableNames.join(", ")}
        </div>
      )}
      <div className="space-y-0.5">
        {forEach.iterations.map((iteration) => (
          <div
            key={iteration.index}
            className="flex items-center gap-1.5 text-(--aw-node-text-muted)"
          >
            {iteration.status === "passed" ? (
              <CheckCircle
                className="w-3.5 h-3.5 text-status-success"
                aria-hidden="true"
              />
            ) : iteration.status === "failed" ? (
              <XCircle
                className="w-3.5 h-3.5 text-status-error"
                aria-hidden="true"
              />
            ) : (
              <Circle className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>Item {iteration.index + 1}</span>
            {iterationRunId(iteration) && workspaceId && (
              <Button
                variant="ghost"
                size="xs"
                icon={<ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />}
                className="nodrag"
                aria-label={`Open item ${iteration.index + 1} run in the target workflow`}
                onClick={() =>
                  void openSubWorkflowRun(
                    workspaceId,
                    subWorkflow.workflowId,
                    iterationRunId(iteration),
                  )
                }
              >
                Open
              </Button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};

interface MappingChipProps {
  inputCount: number;
  outputCount: number;
}

/** `2/1` — how many variables go in and come back out. Absent when neither. */
const MappingChip = ({ inputCount, outputCount }: MappingChipProps) => {
  if (inputCount === 0 && outputCount === 0) return null;

  return (
    <NodeChip
      icon={<ArrowRightLeft className="w-3 h-3" />}
      title={`${countOf(inputCount, "input")}, ${countOf(outputCount, "output")}`}
    >
      {inputCount}/{outputCount}
    </NodeChip>
  );
};

/**
 * The run-strip copy for a finished call: `12 nodes` / `12 nodes · 3 failed`,
 * or `failed <reason>` when the call failed before the child ran (no target,
 * a bad input mapping) and so has no counts to report.
 *
 * Kept out of the component so the node function stays a description of the
 * node rather than a pile of formatting branches.
 */
function summaryFor(
  result: CallResult | undefined,
): NodeRunLine | undefined {
  const subWorkflow = result?.subWorkflow;
  if (!subWorkflow) {
    return result?.error
      ? { operation: "failed", argument: result.error }
      : undefined;
  }

  // The count leads, so the line is a figure: DM Sans tabular, not mono.
  if (subWorkflow.forEach) {
    const operation = countOf(subWorkflow.forEach.itemCount, "item");
    if (subWorkflow.forEach.failedCount > 0) {
      return {
        operation,
        argument: `${subWorkflow.forEach.failedCount} failed`,
        figure: true,
      };
    }
    return { operation, figure: true };
  }

  const operation = countOf(subWorkflow.nodeCount, "node");
  if (subWorkflow.failedNodeCount > 0) {
    return {
      operation,
      argument: `${subWorkflow.failedNodeCount} failed`,
      figure: true,
    };
  }
  return { operation, figure: true };
}

/**
 * Which run to draw. `executionStatus`/`executionResult` are what the canvas
 * writes during a run; the bare `status`/`result` are the older shape still
 * present on stored graphs, so both are read and the newer one wins.
 */
function resolveRun(data: WorkflowCallNodeProps["data"]) {
  const result = data.executionResult ?? data.result;
  return {
    status: data.executionStatus ?? data.status ?? "idle",
    result,
  };
}

/** The rest and activity lines, which both hang off the target's name. */
function describeTarget(
  targetName: string | null | undefined,
  targetWorkflowId: string | null | undefined,
  targetNameResolved: boolean,
) {
  if (!targetName) {
    return {
      restLine: targetWorkflowId
        ? {
            operation: targetNameResolved
              ? "target workflow unavailable"
              : "loading target workflow",
          }
        : { operation: "no target workflow" },
      activityLine: targetNameResolved
        ? { operation: "target workflow unavailable" }
        : { operation: "running" },
    };
  }
  return {
    restLine: { operation: "calls", argument: targetName },
    activityLine: { operation: "running", argument: targetName },
  };
}

interface CallWorkflowBodyProps {
  nodeId: string;
  hasTarget: boolean;
  result: CallResult | undefined;
  workspaceId: string | null | undefined;
}

/** The expanded body: retarget the call, and what the last call reported. */
const CallWorkflowBody = ({
  nodeId,
  hasTarget,
  result,
  workspaceId,
}: CallWorkflowBodyProps) => (
  <div className="space-y-2">
    <OpenNodeEditorButton
      nodeId={nodeId}
      label={hasTarget ? "Change target" : "Choose target workflow"}
      ariaLabel="Open Call workflow editor to change the target"
    />
    {result && (
      <SubWorkflowSummary result={result} workspaceId={workspaceId} />
    )}
  </div>
);

const CallWorkflowNode = ({ id, data, selected = false }: WorkflowCallNodeProps) => {
  const { label, config = {} } = data;
  const { status, result } = resolveRun(data);
  const workspaceId = useSidebarStore((state) => state.activeWorkspaceId);
  const targetWorkflowId = config.targetWorkflowId;
  const [resolvedTargetName, setResolvedTargetName] = useState<
    string | null | undefined
  >(undefined);

  useEffect(() => {
    if (
      !workspaceId ||
      !targetWorkflowId ||
      typeof config.targetWorkflowName === "string"
    ) {
      setResolvedTargetName(undefined);
      return;
    }

    let cancelled = false;
    setResolvedTargetName(undefined);
    void apiweave.workflows
      .get(workspaceId, targetWorkflowId)
      .then((target) => {
        if (!cancelled) setResolvedTargetName(target.name);
      })
      .catch(() => {
        if (!cancelled) setResolvedTargetName(null);
      });

    return () => {
      cancelled = true;
    };
  }, [workspaceId, targetWorkflowId, config.targetWorkflowName]);

  const icon = useMemo(() => <Workflow className="w-4 h-4" />, []);

  const inputCount = Object.keys(config.inputMapping ?? {}).length;
  const outputCount = Object.keys(config.outputMapping ?? {}).length;
  const targetNameResolved =
    typeof config.targetWorkflowName === "string" ||
    resolvedTargetName !== undefined;

  const { restLine, activityLine } = describeTarget(
    config.targetWorkflowName ?? resolvedTargetName ?? null,
    targetWorkflowId,
    targetNameResolved,
  );
  const resultSummary = summaryFor(result);

  return (
    <BaseNode
      title={label ?? NODE_KIND_NAMES.workflow}
      icon={icon}
      status={status}
      selected={selected}
      nodeId={id}
      handleLeft={{ type: "target" }}
      handleRight={{ type: "source" }}
      collapsible={true}
      typeChip={
        <MappingChip inputCount={inputCount} outputCount={outputCount} />
      }
      restLine={restLine}
      activityLine={activityLine}
      {...(resultSummary && { resultSummary })}
      // No metrics row: the result line already carries the counts, and the
      // runner reports no duration for a call — the row only ever repeated
      // "12 nodes" beside a lone "—".
      progress={status === "running" ? "indeterminate" : null}
      className="min-w-node-compact"
    >
      {({ isExpanded }) =>
        isExpanded ? (
          <div className="p-3 space-y-2">
            <CallWorkflowBody
              nodeId={id}
              hasTarget={Boolean(config.targetWorkflowId)}
              result={result}
              workspaceId={workspaceId}
            />
          </div>
        ) : null
      }
    </BaseNode>
  );
};

export default memo(CallWorkflowNode);
