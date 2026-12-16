import { TrendingUp } from "lucide-react";
import { Badge } from "../atoms/Badge";
import { Tooltip } from "../atoms/Tooltip";
import { TruncatedText } from "../atoms/TruncatedText";
import { RunLatencySparkline } from "../molecules/RunLatencySparkline";
import { NodePaletteMethodBadge } from "../../constants/NodePalette";
import { formatRunDuration } from "../../utils/formatRunTime";
import { describeOperationTrend, operationFailureText, operationSlowerText } from "../../utils/runOperationText";
import type { RunOperationsTableProps } from "../../types/RunOperationsTableProps";

/**
 * One grid for every row. Under 56rem of table width the usual, recent and
 * calls columns give way; the Change and Failed columns stay, because they are
 * the ones that say something is wrong.
 */
const GRID =
  "grid grid-cols-[minmax(0,1fr)_9rem_minmax(0,7rem)_3.5rem] items-center gap-x-4 px-4 @4xl:grid-cols-[minmax(0,1fr)_9rem_4.5rem_4.5rem_minmax(0,12rem)_3.5rem_4.5rem]";
const WIDE_ONLY = "hidden @4xl:block";
/** How many calling workflows a row names before it says "and N more". */
const SHOWN_WORKFLOWS = 3;
const FALLBACK_METHOD_CLASS = "text-text-secondary bg-surface-hover border-border";

/** Where a row's times were measured, as a phrase: "on staging", "with no environment". */
function measuredWhere(environmentId: string | null, environmentName: RunOperationsTableProps["environmentName"]): string {
  if (environmentId === null) return "with no environment";
  const name = environmentName(environmentId);
  return name === null ? "on a removed environment" : `on ${name}`;
}

/**
 * The Home page's By API call table: every operation the workflows called
 * recently, newest sample first, with its response-time trend, usual and
 * recent time, what changed, its calls and failures, and the workflows that
 * call it. A workflow's name opens it on the canvas. Across all environments
 * a row's trend, usual and recent times come from the environment of its
 * newest call, which the row names under the trend; calls and failures span
 * every environment.
 */
export function RunOperationsTable({ operations, allEnvironments, environmentName, onOpenWorkflow }: RunOperationsTableProps) {
  return (
    <section aria-label="Response times by API call" className="@container text-text-primary">
      <div aria-hidden="true" className={`${GRID} h-9 text-xs text-text-muted`}>
        <span>API call, and the workflows that call it</span>
        <span>Median, last 7 days</span>
        <span className={`${WIDE_ONLY} text-right`}>Usual</span>
        <span className={`${WIDE_ONLY} text-right`}>Recent</span>
        <span>Change</span>
        <span className={`${WIDE_ONLY} text-right`}>Calls</span>
        <span className="text-right">Failed</span>
      </div>
      {operations.map((operation) => {
        const slower = operationSlowerText(operation);
        const shown = operation.workflows.slice(0, SHOWN_WORKFLOWS);
        const hidden = operation.workflows.slice(SHOWN_WORKFLOWS);
        const measuredIn = allEnvironments ? measuredWhere(operation.environmentId, environmentName) : undefined;
        return (
          <div key={operation.label} className={`${GRID} min-h-14 border-t border-border/50 py-2 hover:bg-surface-hover`}>
            <div className="min-w-0">
              <div className="flex min-w-0 items-center gap-2">
                <Badge variant="ghost" size="sm" className={`min-w-12 justify-center border font-mono ${NodePaletteMethodBadge[operation.method] ?? FALLBACK_METHOD_CLASS}`}>
                  {operation.method}
                </Badge>
                <TruncatedText className="font-mono text-body font-medium">{operation.path}</TruncatedText>
              </div>
              <p className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1 text-xs text-text-secondary">
                {shown.map((workflow, index) => (
                  <span key={workflow.workflowId} className="inline-flex min-w-0 items-center">
                    <Tooltip content={workflow.name}>
                      <button
                        type="button"
                        aria-label={`Open ${workflow.name} on canvas`}
                        onClick={() => onOpenWorkflow(workflow.workflowId)}
                        className="max-w-48 truncate rounded-(--aw-radius-sm) underline decoration-border underline-offset-2 hover:text-text-primary hover:decoration-current focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)"
                      >
                        {workflow.name}
                      </button>
                    </Tooltip>
                    {index < shown.length - 1 || hidden.length > 0 ? "," : ""}
                  </span>
                ))}
                {hidden.length > 0 && (
                  <span title={hidden.map((workflow) => workflow.name).join(", ")}>
                    and {hidden.length} more
                    <span className="sr-only">: {hidden.map((workflow) => workflow.name).join(", ")}</span>
                  </span>
                )}
              </p>
            </div>
            <div className="min-w-0">
              <RunLatencySparkline slots={operation.latency} usualMs={operation.pace.usualMs} slower={operation.pace.slower} label={describeOperationTrend(operation, undefined, measuredIn)} />
              {measuredIn !== undefined && (
                <p aria-hidden="true" className="text-2xs text-text-muted">
                  <TruncatedText className="block" content={`Trend, usual and recent times ${measuredIn}, where this call last ran`}>
                    {measuredIn}
                  </TruncatedText>
                </p>
              )}
            </div>
            <span className={`${WIDE_ONLY} text-right text-xs tabular-nums text-text-secondary`}>{formatRunDuration(operation.pace.usualMs)}</span>
            <span className={`${WIDE_ONLY} text-right text-xs tabular-nums text-text-secondary`}>{formatRunDuration(operation.pace.recentMs)}</span>
            {slower === null ? (
              <span />
            ) : (
              <span className="flex min-w-0 items-start gap-1.5 text-xs tabular-nums text-text-secondary">
                <TrendingUp aria-hidden="true" className="mt-px h-3.5 w-3.5 shrink-0 text-status-warning" />
                <span className="leading-snug">{slower}</span>
              </span>
            )}
            <span className={`${WIDE_ONLY} text-right text-xs tabular-nums text-text-secondary`}>{operation.calls}</span>
            <span
              className={`text-right text-xs tabular-nums ${operation.failures > 0 ? "text-status-error" : "text-text-muted"}`}
              title={operationFailureText(operation)}
            >
              <span aria-hidden="true">{operation.failures}</span>
              <span className="sr-only">{operationFailureText(operation)}</span>
            </span>
          </div>
        );
      })}
    </section>
  );
}
