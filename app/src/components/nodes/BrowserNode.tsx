import { memo, useMemo } from "react";
import {
  AlertTriangle,
  CircleCheck,
  Download,
  Globe,
  Keyboard,
  ListChecks,
  MousePointer2,
  MousePointerClick,
  SquareCheck,
  TextCursorInput,
  type LucideIcon,
} from "lucide-react";
import { BaseNode } from "../atoms/flow/BaseNode";
import { NodeChip } from "../atoms/flow/NodeChip";
import { BrowserNodeBody } from "./BrowserNodeBody";
import { secretNameOf } from "../node-modal/SecretNameField";
import { useSecretNamesInScope } from "../../hooks/useSecretNamesInScope";
import { NODE_KIND_NAMES } from "../../constants/NodeKinds";
import { formatDuration } from "../../utils/formatNodeMetrics";
import { browserStepSummary, draftFromConfig } from "../../utils/browserStep";
import type { BrowserAction } from "@shared/types/BrowserAction";
import type { BrowserNodeProps } from "../../types/BrowserNodeProps";

const ACTION_ICONS: Readonly<Record<BrowserAction, LucideIcon>> = {
  navigate: Globe,
  click: MousePointerClick,
  fill: TextCursorInput,
  press: Keyboard,
  select: ListChecks,
  check: SquareCheck,
  uncheck: SquareCheck,
  hover: MousePointer2,
  "expect-visible": CircleCheck,
  "expect-text": CircleCheck,
  "expect-value": CircleCheck,
  "expect-url": CircleCheck,
  extract: Download,
  "needs-review": AlertTriangle,
};

/**
 * The secret a Fill step reads that no stored secret answers to, or "". A
 * recorded password that matched none is `{{secrets.UNSET_PASSWORD_1}}` until
 * the user sets it.
 */
function useMissingSecret(action: BrowserAction, value: string): string {
  const { names } = useSecretNamesInScope();
  const secret = action === "fill" ? secretNameOf(value) : "";
  return secret !== "" && names !== null && !names.includes(secret)
    ? secret
    : "";
}

/** One browser step on the canvas: what it does at rest, and where the page was after it ran. */
function BrowserNode({ id, data, selected }: BrowserNodeProps) {
  const draft = draftFromConfig(data.config);
  const action = draft.action;
  const summary = browserStepSummary(data.config);
  const secret = useMissingSecret(action, draft.value);
  const status = data.executionStatus ?? "idle";
  const page = data.executionResult?.browser?.title ?? data.executionResult?.browser?.url;
  const duration = formatDuration(data.executionResult?.duration);
  const Icon = ACTION_ICONS[action];
  const icon = useMemo(() => <Icon className="h-4 w-4" />, [Icon]);

  return (
    <BaseNode
      title={data.label ?? NODE_KIND_NAMES.browser}
      icon={icon}
      status={status}
      selected={selected ?? false}
      nodeId={id}
      editable
      handleLeft={{ type: "target" }}
      handleRight={{ type: "source" }}
      collapsible={true}
      typeChip={
        <>
          {action === "needs-review" && (
            <NodeChip
              tone="warning"
              title="This recorded step needs review before it can run"
            >
              Needs review
            </NodeChip>
          )}
          {secret !== "" && (
            <NodeChip tone="warning" title={`The secret ${secret} is not set: runs are refused until it is`}>
              needs secret
            </NodeChip>
          )}
          <NodeChip>Web</NodeChip>
        </>
      }
      restLine={summary}
      activityLine={summary}
      {...(page === undefined ? {} : { resultSummary: { operation: "on", argument: page } })}
      metrics={duration ? [{ label: "duration", value: duration }] : []}
      progress={status === "running" ? "indeterminate" : null}
      // The locator is arbitrary text and the widest node in the graph:
      // `max-w-node` (320px) is wider than the 300px spacing the canvas lays
      // steps out on, so a long locator ran under the next node. 288px keeps
      // the column inside that spacing; the rest line then truncates with the
      // full locator in its `title`.
      className="min-w-node-compact max-w-72!"
    >
      {({ isExpanded }) =>
        isExpanded ? (
          <BrowserNodeBody nodeId={id} status={status} summary={summary} result={data.executionResult} />
        ) : null
      }
    </BaseNode>
  );
}

export default memo(BrowserNode);
