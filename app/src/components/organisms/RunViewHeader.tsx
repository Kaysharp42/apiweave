import {
  CornerDownRight,
  FileCode,
  FileSpreadsheet,
  FileText,
  Play,
  RotateCcw,
  Timer,
  Trash2,
  Zap,
} from "lucide-react";
import { RUN_STATUS_BADGE } from "../../constants/runStatus";
import type { RunViewFacts, RunViewHeaderProps } from "../../types";
import {
  formatRunDuration,
  formatRunRelativeTime,
} from "../../utils/formatRunTime";
import { formatRunIteration } from "../../utils/formatRunIteration";
import { hasRunFilm, isLiveRunStatus } from "../../utils/runViewFacts";
import { Button } from "../atoms/Button";
import { IconButton } from "../atoms/IconButton";
import { ActionMenu } from "../molecules/ActionMenu";
import { StatusBadge } from "../molecules/StatusBadge";

function RunViewMeta({ facts }: { readonly facts: RunViewFacts }) {
  const { status, duration, trigger, resumeFromRunId, iteration, failedCount } =
    facts;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-secondary">
      <span className="flex items-center @[480px]:hidden">
        <StatusBadge {...RUN_STATUS_BADGE[status]} size="xs" />
      </span>
      <span className="flex items-center gap-1">
        <Timer className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{formatRunDuration(duration)}</span>
      </span>
      {trigger !== undefined && (
        <span className="flex items-center gap-1">
          <Zap className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="capitalize">{trigger}</span>
        </span>
      )}
      {resumeFromRunId !== null && (
        <span
          className="flex items-center gap-1"
          title={`Reused results from run ${resumeFromRunId}`}
        >
          <CornerDownRight className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Rerun of {resumeFromRunId.slice(0, 8)}</span>
        </span>
      )}
      {iteration !== null && (
        <span className="flex items-center gap-1">
          <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{formatRunIteration(iteration)}</span>
        </span>
      )}
      {status === "failed" && failedCount > 0 && (
        <span className="text-status-error">
          {failedCount} node{failedCount > 1 ? "s" : ""} failed
        </span>
      )}
    </div>
  );
}

function RunViewActions({
  runId,
  facts,
  onRerunFailed,
  onWatch,
  onExport,
  onRequestDelete,
}: Omit<RunViewHeaderProps, "headingRef">) {
  return (
    <div className="flex shrink-0 items-center gap-1">
      {hasRunFilm(facts) && (
        <Button
          variant="secondary"
          size="xs"
          icon={<Play className="h-3.5 w-3.5" />}
          onClick={() => onWatch(runId)}
        >
          Watch
        </Button>
      )}
      {facts.status === "failed" && facts.failedCount > 0 && (
        <IconButton
          onClick={() => onRerunFailed(runId, true)}
          variant="ghost"
          size="xs"
          tooltip="Rerun failed branches"
          aria-label={`Rerun the failed branches of run ${runId}`}
        >
          <RotateCcw className="h-4 w-4" />
        </IconButton>
      )}
      {!isLiveRunStatus(facts.status) && (
        <ActionMenu
          label={`More actions for run ${runId.slice(0, 8)}`}
          items={[
            {
              label: "Export JUnit XML",
              icon: FileCode,
              onSelect: () => onExport(runId, "junit"),
            },
            {
              label: "Export HTML report",
              icon: FileText,
              onSelect: () => onExport(runId, "html"),
            },
            {
              label: "Delete run…",
              icon: Trash2,
              intent: "error",
              separatorBefore: true,
              onSelect: () => onRequestDelete(runId),
            },
          ]}
        />
      )}
    </div>
  );
}

/** The Runs tab's run view: when the run happened, its figures and its actions. */
export function RunViewHeader(props: RunViewHeaderProps) {
  const { facts, headingRef } = props;
  const { createdAt, status } = facts;
  return (
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <span className="hidden @[480px]:inline-flex">
            <StatusBadge {...RUN_STATUS_BADGE[status]} size="xs" />
          </span>
          <h2
            ref={headingRef}
            tabIndex={-1}
            title={
              createdAt !== null
                ? new Date(createdAt).toLocaleString()
                : undefined
            }
            className="truncate text-heading font-semibold text-text-primary"
          >
            {createdAt !== null ? formatRunRelativeTime(createdAt) : "Run"}
          </h2>
        </div>
        <RunViewMeta facts={facts} />
      </div>
      <RunViewActions {...props} />
    </div>
  );
}
