import { memo, useMemo } from "react";
import { subWorkflowWarning } from "@shared/text/subWorkflowWarning";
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
import { useCallWorkflowTargetName } from "../../hooks/useCallWorkflowTargetName";
import type { WorkflowCallNodeProps } from "../../types/WorkflowCallNodeProps";
import type { NodeRunLine } from "../../types/NodeRunLine";

type CallResult = NonNullable<WorkflowCallNodeProps["data"]["result"]>;
type SubWorkflow = NonNullable<CallResult["subWorkflow"]>;

/**
 * Open the callee in a tab and show the run this call produced.
 *
 * The request is parked on the canvas store *before* the tab switch: the
 * target canvas mounts fresh on activation and reads it there. Clearing it
 * again on a failed lookup keeps a stale request from opening the Runs tab
 * the next time that workflow is opened by hand.
 */
async function openSubWorkflowRun(
  workspaceId: string,
  workflowId: string,
  runId: string,
): Promise<void> {
  useCanvasStore.getState().openWorkflowRun(workflowId, runId);
  try {
    useTabStore.getState().openTab(await apiweave.workflows.get(workspaceId, workflowId));
  } catch {
    useCanvasStore.getState().clearPendingRun();
  }
}

function iterationRunId(iteration: { runId?: string | undefined }): string {
  return iteration.runId ?? "";
}

/** `1 node`, `12 nodes`. */
function countOf(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** `12 nodes`, then `, 3 failed` when any did. */
function CountsLine({
  count,
  noun,
  failed,
}: {
  count: number;
  noun: string;
  failed: number;
}) {
  return (
    <div className="text-text-secondary">
      {countOf(count, noun)}
      {failed > 0 && `, ${failed} failed`}
    </div>
  );
}

/** The variables the call wrote back into the caller; nothing when it mapped none. */
function MappedVariables({
  names,
  className,
}: {
  names: string[];
  className: string;
}) {
  if (names.length === 0) return null;
  return <div className={className}>Mapped: {names.join(", ")}</div>;
}

/** A ghost button that opens one child run in the target workflow. */
function OpenRunButton({
  workspaceId,
  workflowId,
  runId,
  className,
  ariaLabel,
  children,
}: {
  workspaceId: string;
  workflowId: string;
  runId: string;
  className: string;
  ariaLabel?: string;
  children: string;
}) {
  return (
    <Button
      variant="ghost"
      size="xs"
      icon={<ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />}
      className={className}
      {...(ariaLabel ? { "aria-label": ariaLabel } : {})}
      onClick={() => void openSubWorkflowRun(workspaceId, workflowId, runId)}
    >
      {children}
    </Button>
  );
}

interface SubWorkflowSummaryProps {
  result: CallResult;
  workspaceId: string | null | undefined;
}

/** Passed or failed, then the call's message or the reason it failed. */
function SubWorkflowHeader({
  subWorkflow,
  result,
}: {
  subWorkflow: SubWorkflow;
  result: CallResult;
}) {
  return (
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
  );
}

/** A plain (not for-each) call: node counts, the variables it mapped back, and a link to its run. */
function SingleCallSummary({
  subWorkflow,
  workspaceId,
  showCounts,
}: {
  subWorkflow: SubWorkflow;
  workspaceId: string | null | undefined;
  showCounts: boolean;
}) {
  // Pre-fix runs (and harness runs, which persist nothing) carry no child run.
  const subRunId = subWorkflow.runId;
  return (
    <>
      {showCounts && (
        <CountsLine
          count={subWorkflow.nodeCount}
          noun="node"
          failed={subWorkflow.failedNodeCount}
        />
      )}
      <MappedVariables
        names={subWorkflow.outputVariableNames}
        className="mt-1 text-(--aw-node-text-muted)"
      />
      {subRunId && workspaceId && (
        <OpenRunButton
          workspaceId={workspaceId}
          workflowId={subWorkflow.workflowId}
          runId={subRunId}
          className="nodrag mt-2"
        >
          Open this run in the target workflow
        </OpenRunButton>
      )}
    </>
  );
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
  // The run strip above already reports the counts ("12 nodes · 1 failed").
  // On a failure the expanded body only adds the reason; repeating the counts
  // here said the same thing twice.
  const showCounts = result.error === undefined;
  // A failed call speaks through its error.
  const warning =
    subWorkflow.status === "passed" && subWorkflowWarning(subWorkflow);
  const Summary = subWorkflow.forEach ? ForEachSummary : SingleCallSummary;

  return (
    <div className="rounded-node-ctl bg-well p-2 text-xs shadow-inset">
      <SubWorkflowHeader subWorkflow={subWorkflow} result={result} />
      {warning && (
        <p className="mt-1 wrap-break-word text-status-warning">{warning}</p>
      )}
      <Summary
        subWorkflow={subWorkflow}
        workspaceId={workspaceId}
        showCounts={showCounts}
      />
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
        <CountsLine
          count={forEach.itemCount}
          noun="item"
          failed={forEach.failedCount}
        />
      )}
      <MappedVariables
        names={subWorkflow.outputVariableNames}
        className="text-(--aw-node-text-muted)"
      />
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
              <OpenRunButton
                workspaceId={workspaceId}
                workflowId={subWorkflow.workflowId}
                runId={iterationRunId(iteration)}
                className="nodrag"
                ariaLabel={`Open item ${iteration.index + 1} run in the target workflow`}
              >
                Open
              </OpenRunButton>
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
  const operation = subWorkflow.forEach
    ? countOf(subWorkflow.forEach.itemCount, "item")
    : countOf(subWorkflow.nodeCount, "node");
  const argument = summaryOutcome(subWorkflow);
  return { operation, ...(argument && { argument }), figure: true };
}

/** What follows the count: the failures, else the warnings of a passed call. */
function summaryOutcome(subWorkflow: SubWorkflow): string | undefined {
  const failed =
    subWorkflow.forEach?.failedCount ?? subWorkflow.failedNodeCount;
  if (failed > 0) return `${failed} failed`;
  const { status, warningCount } = subWorkflow;
  return status === "passed" && warningCount
    ? countOf(warningCount, "warning")
    : undefined;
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
  const targetName = useCallWorkflowTargetName(
    workspaceId,
    targetWorkflowId,
    config.targetWorkflowName,
  );

  const icon = useMemo(() => <Workflow className="w-4 h-4" />, []);

  const inputCount = Object.keys(config.inputMapping ?? {}).length;
  const outputCount = Object.keys(config.outputMapping ?? {}).length;
  const { restLine, activityLine } = describeTarget(
    targetName ?? null,
    targetWorkflowId,
    targetName !== undefined,
  );
  const resultSummary = summaryFor(result);

  return (
    <BaseNode
      title={label ?? NODE_KIND_NAMES.workflow}
      icon={icon}
      status={status}
      selected={selected}
      nodeId={id}
      editable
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
