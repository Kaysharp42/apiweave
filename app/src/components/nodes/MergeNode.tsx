import { memo, useMemo } from "react";
import {
  GitMerge,
  CheckCircle,
  SquareCheckBig,
  Filter,
  AlertTriangle,
  Clock,
  ArrowRight,
  ArrowLeft,
  Sparkles,
} from "lucide-react";
import { BaseNode } from "../atoms/flow/BaseNode";
import { NodeChip } from "../atoms/flow/NodeChip";
import { OpenNodeEditorButton } from "../atoms/flow/OpenNodeEditorButton";
import { NODE_KIND_NAMES } from "../../constants/NodeKinds";
import type { MergeNodeProps, BranchInfo } from "../../types/MergeNodeProps";

const BranchMapping = ({ branches }: { branches: BranchInfo[] }) => (
  <div className="mt-1 space-y-1">
    {branches.map((b) => (
      <div
        key={b.index}
        className="rounded-node-ctl bg-well px-1.5 py-1 text-xs shadow-inset"
      >
        <span className="font-medium truncate text-text-primary">
          {b.edgeLabel ?? b.label ?? `Branch ${b.index}`}
        </span>
        <span className="mx-1 text-(--aw-node-text-muted)">
          {"\u2192"}
        </span>
        <code className="font-mono text-text-primary">prev[{b.index}]</code>
        {b.nodeId && (
          <>
            <span className="mx-1 text-(--aw-node-text-muted)">
              {"\u2192"}
            </span>
            <span className="truncate font-medium text-text-primary">
              {b.nodeId}
            </span>
          </>
        )}
        {b.statusCode && b.statusCode !== "N/A" && (
          <span className="ml-1 text-(--aw-node-text-muted)">
            ({b.statusCode})
          </span>
        )}
      </div>
    ))}
    <div className="mt-1 text-xs text-(--aw-node-text-muted)">
      Example:{" "}
      <code className="font-mono text-text-primary">
        {"{{prev[0].response.body.id}}"}
      </code>
    </div>
  </div>
);

type MergeStrategy = "all" | "any" | "first" | "conditional";

interface StrategyMeta {
  icon: React.ReactNode;
  /** The expanded row's sentence. */
  desc: string;
  /** The collapsed rest line: short, because it sets the node's width. */
  rest: string;
}

const MergeNode = ({ id, data, selected = false }: MergeNodeProps) => {
  const { label, config = {}, executionStatus, executionResult } = data;
  const mergeStrategy = config.mergeStrategy ?? "all";
  const status = executionStatus ?? data.status ?? "idle";
  const result = executionResult ?? data.result;

  const icon = useMemo(() => <GitMerge className="w-4 h-4" />, []);

  const typeChip = useMemo(() => {
    if (!(data.incomingBranchCount && data.incomingBranchCount > 1))
      return null;

    return (
      <NodeChip
        icon={<ArrowLeft className="w-3 h-3" />}
        title={`Merging ${data.incomingBranchCount} branches`}
      >
        {data.incomingBranchCount}
      </NodeChip>
    );
  }, [data.incomingBranchCount]);

  const strategyMeta: Record<MergeStrategy, StrategyMeta> = {
    all: {
      icon: <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
      desc: "Waits for all branches (AND)",
      rest: "Waits for all branches",
    },
    any: {
      icon: <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
      desc: "Continues when any branch completes (OR)",
      rest: "Continues when any completes",
    },
    first: {
      icon: <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
      desc: "Uses the first completed branch",
      rest: "Uses first completed branch",
    },
    conditional: {
      icon: <Filter className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
      desc: "Merges matching conditions",
      rest: "Merges matching conditions",
    },
  };

  const {
    icon: stratIcon,
    desc: stratDesc,
    rest: stratRest,
  } =
    strategyMeta[mergeStrategy as MergeStrategy] ?? strategyMeta.all;

  const branchCount = data.incomingBranchCount ?? 0;
  const mergedCount = result?.branchCount;
  const branchWord = (count: number) => (count === 1 ? "branch" : "branches");
  const conditionalResult = result?.mergeStrategy === "conditional";

  // A failed merge has no merged count, and without a line of its own the
  // strip would fall back to the strategy sentence — "Continues when any
  // completes" on a node that did not continue. It says it failed, and why
  // when the run gave a reason.
  const failure =
    status === "error"
      ? {
          operation: "failed",
          ...(result && "error" in result && typeof result.error === "string"
            ? { argument: result.error }
            : {}),
        }
      : undefined;
  const resultLine =
    failure ??
    (mergedCount !== undefined
      ? {
          operation: "merged",
          argument: `${mergedCount} ${branchWord(mergedCount)}`,
        }
      : undefined);

  return (
    <BaseNode
      title={label ?? NODE_KIND_NAMES.merge}
      icon={icon}
      status={status}
      selected={selected}
      nodeId={id}
      handleLeft={{ type: "target" }}
      handleRight={{ type: "source" }}
      collapsible={true}
      typeChip={typeChip}
      // A sentence, not code: prose keeps "Waits for all branches" in DM Sans
      // rather than setting the whole line in mono.
      restLine={{ operation: stratRest, prose: true }}
      activityLine={{
        operation: "waiting on",
        argument: `${branchCount} ${branchWord(branchCount)}`,
      }}
      {...(resultLine && { resultSummary: resultLine })}
      progress={status === "running" ? "indeterminate" : null}
      className="min-w-node-compact"
    >
      {({ isExpanded }) =>
        isExpanded ? (
          <div className="space-y-2 p-3">
            {/* The strategy is read here and changed in the modal: a select
                that ignored its input announced an editable combobox and lied. */}
            <div className="flex items-center gap-1.5 text-xs">
              <span className="text-text-secondary">{stratIcon}</span>
              <span className="flex-1 text-text-primary">{stratDesc}</span>
            </div>
            <OpenNodeEditorButton
              nodeId={id}
              label="Change strategy"
              ariaLabel="Open merge node editor to change strategy"
            />

            {/* A failed merge has no merged count: the box would announce
                "Merged branches" over an empty result. It opens only once
                there is an outcome to show. Its warning is not tied to the
                count, so it stays a line of its own whether the merge
                succeeded or failed. */}
            {result?.warning && (
              <div className="flex gap-1.5 text-xs text-status-warning">
                <AlertTriangle
                  className="mt-0.5 w-3 h-3 shrink-0"
                  aria-hidden="true"
                />
                <span>{result.warning}</span>
              </div>
            )}

            {result && mergedCount !== undefined && (
              <div className="space-y-1 rounded-node-ctl bg-well p-2 text-xs shadow-inset">
                <div className="flex items-center gap-1.5 text-text-primary">
                  <CheckCircle
                    className="w-4 h-4 shrink-0 text-text-secondary"
                    aria-hidden="true"
                  />
                  <span className="font-medium">
                    {conditionalResult
                      ? "Conditions passed"
                      : "Merged branches"}
                  </span>
                </div>

                {result.branchCount !== undefined && (
                  <div className="flex flex-wrap gap-1">
                    <NodeChip icon={<SquareCheckBig className="w-3 h-3" />}>
                      {result.branchCount} {branchWord(result.branchCount)}{" "}
                      {conditionalResult ? "passed" : "merged"}
                    </NodeChip>
                  </div>
                )}

                {result.branches && result.branches.length > 0 && (
                  <BranchMapping branches={result.branches} />
                )}

                {result.mergedAt && (
                  <div className="text-(--aw-node-text-muted)">
                    {new Date(result.mergedAt).toLocaleTimeString()}
                  </div>
                )}
              </div>
            )}

            {data.incomingBranchCount &&
              data.incomingBranchCount > 1 &&
              !result && (
                <div className="space-y-1 rounded-node-ctl bg-well p-2 text-xs shadow-inset">
                  <div className="flex items-center gap-1 text-text-secondary">
                    <GitMerge
                      className="w-3 h-3 shrink-0"
                      aria-hidden="true"
                    />
                    <span className="font-medium">
                      Branch to variable mapping
                    </span>
                  </div>
                  {data.incomingBranches &&
                  data.incomingBranches.length > 0 ? (
                    <BranchMapping branches={data.incomingBranches} />
                  ) : (
                    <div className="space-y-0.5 text-text-secondary">
                      <div>
                        This node merges {data.incomingBranchCount} branches
                      </div>
                      <div className="text-(--aw-node-text-muted)">
                        Use{" "}
                        <code className="font-mono text-text-primary">
                          {"{{prev[0]}}"}
                        </code>
                        ,{" "}
                        <code className="font-mono text-text-primary">
                          {"{{prev[1]}}"}
                        </code>
                        , etc.
                      </div>
                    </div>
                  )}
                </div>
              )}
          </div>
        ) : null
      }
    </BaseNode>
  );
};

export default memo(MergeNode);
