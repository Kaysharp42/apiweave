import { memo, useMemo } from "react";
import { GitMerge, Filter, Clock, ArrowRight, ArrowLeft, Sparkles } from "lucide-react";
import { BaseNode } from "../atoms/flow/BaseNode";
import { NodeChip } from "../atoms/flow/NodeChip";
import { MergeNodeBody, branchWord } from "./MergeNodeBody";
import { NODE_KIND_NAMES } from "../../constants/NodeKinds";
import type { MergeNodeProps, MergeResult } from "../../types/MergeNodeProps";

type MergeStrategy = "all" | "any" | "first" | "conditional";

interface StrategyMeta {
  icon: React.ReactNode;
  /** The expanded row's sentence. */
  desc: string;
  /** The collapsed rest line: short, because it sets the node's width. */
  rest: string;
}

const STRATEGY_META: Record<MergeStrategy, StrategyMeta> = {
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

// A failed merge has no merged count, and without a line of its own the
// strip would fall back to the strategy sentence — "Continues when any
// completes" on a node that did not continue. It says it failed, and why
// when the run gave a reason.
function mergeResultLine(status: string, result: MergeResult | undefined) {
  if (status === "error") {
    return {
      operation: "failed",
      ...(result && "error" in result && typeof result.error === "string"
        ? { argument: result.error }
        : {}),
    };
  }
  const mergedCount = result?.branchCount;
  return mergedCount === undefined
    ? undefined
    : {
        operation: "merged",
        argument: `${mergedCount} ${branchWord(mergedCount)}`,
      };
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

  const {
    icon: stratIcon,
    desc: stratDesc,
    rest: stratRest,
  } =
    STRATEGY_META[mergeStrategy as MergeStrategy] ?? STRATEGY_META.all;

  const branchCount = data.incomingBranchCount ?? 0;

  const resultLine = mergeResultLine(status, result);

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
          <MergeNodeBody
            id={id}
            data={data}
            result={result}
            strategyIcon={stratIcon}
            strategyDescription={stratDesc}
          />
        ) : null
      }
    </BaseNode>
  );
};

export default memo(MergeNode);
