import type { ReactNode } from "react";
import {
  GitMerge,
  CheckCircle,
  SquareCheckBig,
  AlertTriangle,
} from "lucide-react";
import { NodeChip } from "../atoms/flow/NodeChip";
import { OpenNodeEditorButton } from "../atoms/flow/OpenNodeEditorButton";
import type {
  BranchInfo,
  MergeNodeData,
  MergeResult,
} from "../../types/MergeNodeProps";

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

export function branchWord(count: number): string {
  return count === 1 ? "branch" : "branches";
}

/** A finished merge: how many branches passed or merged, which ones, and when. */
function MergeOutcome({
  result,
  mergedCount,
}: {
  result: MergeResult;
  mergedCount: number;
}) {
  const conditionalResult = result.mergeStrategy === "conditional";
  return (
    <div className="space-y-1 rounded-node-ctl bg-well p-2 text-xs shadow-inset">
      <div className="flex items-center gap-1.5 text-text-primary">
        <CheckCircle
          className="w-4 h-4 shrink-0 text-text-secondary"
          aria-hidden="true"
        />
        <span className="font-medium">
          {conditionalResult ? "Conditions passed" : "Merged branches"}
        </span>
      </div>

      <div className="flex flex-wrap gap-1">
        <NodeChip icon={<SquareCheckBig className="w-3 h-3" />}>
          {mergedCount} {branchWord(mergedCount)}{" "}
          {conditionalResult ? "passed" : "merged"}
        </NodeChip>
      </div>

      {result.branches && result.branches.length > 0 && (
        <BranchMapping branches={result.branches} />
      )}

      {result.mergedAt && (
        <div className="text-(--aw-node-text-muted)">
          {new Date(result.mergedAt).toLocaleTimeString()}
        </div>
      )}
    </div>
  );
}

/** Before a run: which incoming branch is which `prev[n]`. */
function IncomingBranches({
  count,
  branches,
}: {
  count: number;
  branches: BranchInfo[] | undefined;
}) {
  return (
    <div className="space-y-1 rounded-node-ctl bg-well p-2 text-xs shadow-inset">
      <div className="flex items-center gap-1 text-text-secondary">
        <GitMerge className="w-3 h-3 shrink-0" aria-hidden="true" />
        <span className="font-medium">Branch to variable mapping</span>
      </div>
      {branches && branches.length > 0 ? (
        <BranchMapping branches={branches} />
      ) : (
        <div className="space-y-0.5 text-text-secondary">
          <div>This node merges {count} branches</div>
          <div className="text-(--aw-node-text-muted)">
            Use{" "}
            <code className="font-mono text-text-primary">{"{{prev[0]}}"}</code>
            ,{" "}
            <code className="font-mono text-text-primary">{"{{prev[1]}}"}</code>
            , etc.
          </div>
        </div>
      )}
    </div>
  );
}

/** The expanded merge node: its strategy, any warning, and the outcome or the branch mapping. */
export function MergeNodeBody({
  id,
  data,
  result,
  strategyIcon,
  strategyDescription,
}: {
  id: string;
  data: MergeNodeData;
  result: MergeResult | undefined;
  strategyIcon: ReactNode;
  strategyDescription: string;
}) {
  const mergedCount = result?.branchCount;
  const incomingCount = data.incomingBranchCount;
  return (
    <div className="space-y-2 p-3">
      {/* The strategy is read here and changed in the modal: a select
          that ignored its input announced an editable combobox and lied. */}
      <div className="flex items-center gap-1.5 text-xs">
        <span className="text-text-secondary">{strategyIcon}</span>
        <span className="flex-1 text-text-primary">{strategyDescription}</span>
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
        <MergeOutcome result={result} mergedCount={mergedCount} />
      )}

      {incomingCount && incomingCount > 1 && !result && (
        <IncomingBranches count={incomingCount} branches={data.incomingBranches} />
      )}
    </div>
  );
}
