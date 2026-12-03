import { useCallback } from "react";
import {
  ClipboardList,
  CornerDownRight,
  FileCode,
  FileSpreadsheet,
  FileText,
  RotateCcw,
  Timer,
  Trash2,
  Activity,
  Zap,
} from "lucide-react";
import type { RunSummary } from "@shared/types/RunSummary";
import { RUN_STATUS_BADGE } from "../../constants/runStatus";
import { formatRunDuration, formatRunRelativeTime } from "../../utils/formatRunTime";
import { IconButton } from "../atoms/IconButton";
import { Button } from "../atoms/Button";
import { Spinner } from "../atoms/Spinner";
import { Badge } from "../atoms/Badge";
import { ActionMenu } from "../molecules/ActionMenu";
import { ConfirmDialog } from "../molecules/ConfirmDialog";
import { EmptyState } from "../molecules/EmptyState";
import { ListRow } from "../molecules/ListRow";
import { Notice } from "../molecules/Notice";
import { RowList } from "../molecules/RowList";
import { StatusBadge } from "../molecules/StatusBadge";
import type { RunHistoryListProps } from "../../types";

const LIVE_STATUSES: ReadonlySet<RunSummary["status"]> = new Set([
  "pending",
  "running",
]);

/**
 * A workflow's run history as rows: the count line, status, age and meta, the
 * per-row actions, "Load more", and the loading, error and empty states. The
 * delete confirmation it raises serves both a row's menu and "Clear history".
 *
 * It is chrome, not canvas: one `RowList`, the shared status map and the
 * `ListRow` selected plate. It renders no header of its own, so it fits both
 * the modal body and the side panel.
 */
export function RunHistoryList({
  history,
  markedRunId,
  markedLabel,
  onSelectRun,
  onShowTimeline,
  onRerunFailed,
  headerExtra,
  padded = true,
}: RunHistoryListProps) {
  const { runs, isLoading, error, pendingDelete, nextCursor } = history;

  // A stable callback, so the row is scrolled once when it mounts rather than
  // on every render that follows.
  const scrollIntoView = useCallback((el: HTMLElement | null) => {
    el?.scrollIntoView({ block: "center" });
  }, []);

  const pendingIsClear = pendingDelete?.kind === "clear";
  // The modal body is edge to edge, so the list pads its own text rows. The
  // side panel's body already has padding, and passes `padded={false}`.
  const gutter = padded ? "px-5" : "";

  return (
    <>
      {runs.length > 0 && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 pt-4 pb-2 ${gutter}`}
        >
          <p className="text-xs text-text-secondary tabular-nums">
            {runs.length}
            {nextCursor !== null ? "+" : ""} run
            {runs.length !== 1 || nextCursor !== null ? "s" : ""}, newest first
          </p>
          {headerExtra}
        </div>
      )}
      {error !== null && (
        <div className={`${gutter} ${runs.length > 0 ? "pb-2" : "py-4"}`}>
          <Notice tone="error">{error}</Notice>
        </div>
      )}
      {isLoading && runs.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 py-12">
          <Spinner size="lg" />
          <p className="text-body text-text-secondary">Loading runs…</p>
        </div>
      ) : runs.length === 0 ? (
        // A failed load is not an empty history; the notice above says so.
        error === null && (
          <EmptyState
            icon={
              <ClipboardList
                className="h-12 w-12 text-text-muted"
                strokeWidth={1.5}
                aria-hidden="true"
              />
            }
            title="No runs yet"
            description="Run this workflow to see its results here."
          />
        )
      ) : (
        <div
          className={`transition-opacity ${isLoading ? "opacity-50" : "opacity-100"}`}
        >
          <RowList ariaLabel="Run history">
            {runs.map((run) => {
              const isMarked = run.runId === markedRunId;
              const isLive = LIVE_STATUSES.has(run.status);
              return (
                <ListRow
                  key={run.runId}
                  selected={isMarked}
                  onSelect={() => onSelectRun(run)}
                  leading={
                    <StatusBadge
                      {...RUN_STATUS_BADGE[run.status]}
                      size="xs"
                    />
                  }
                  title={
                    <span
                      ref={isMarked ? scrollIntoView : undefined}
                      data-run-id={run.runId}
                      title={new Date(run.createdAt).toLocaleString()}
                    >
                      {formatRunRelativeTime(run.createdAt)}
                    </span>
                  }
                  badges={
                    isMarked ? (
                      <Badge variant="secondary" size="xs">
                        {markedLabel}
                      </Badge>
                    ) : undefined
                  }
                  metaWrap
                  meta={
                    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="flex items-center gap-1">
                        <Timer className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{formatRunDuration(run.duration)}</span>
                      </span>
                      {run.trigger && (
                        <span className="flex items-center gap-1">
                          <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                          <span className="capitalize">{run.trigger}</span>
                        </span>
                      )}
                      {run.resumeFromRunId && (
                        <span
                          className="flex items-center gap-1"
                          title={`Reused results from run ${run.resumeFromRunId}`}
                        >
                          <CornerDownRight
                            className="h-3.5 w-3.5"
                            aria-hidden="true"
                          />
                          <span>
                            Rerun of {run.resumeFromRunId.slice(0, 8)}
                          </span>
                        </span>
                      )}
                      {run.iteration && (
                        <span className="flex items-center gap-1">
                          <FileSpreadsheet
                            className="h-3.5 w-3.5"
                            aria-hidden="true"
                          />
                          <span>
                            Iteration {run.iteration.index}/
                            {run.iteration.count}
                          </span>
                        </span>
                      )}
                      {run.status === "failed" && run.failedNodeCount > 0 && (
                        <span className="text-status-error">
                          {run.failedNodeCount} node
                          {run.failedNodeCount > 1 ? "s" : ""} failed
                        </span>
                      )}
                    </span>
                  }
                  actions={
                    <>
                      {onShowTimeline && (
                        <IconButton
                          onClick={() => onShowTimeline(run.runId)}
                          variant="ghost"
                          size="xs"
                          tooltip="View run timeline"
                          aria-label={`View timeline for run ${run.runId}`}
                        >
                          <Activity className="h-4 w-4" />
                        </IconButton>
                      )}
                      {onRerunFailed &&
                        run.status === "failed" &&
                        run.failedNodeCount > 0 && (
                          <IconButton
                            onClick={() => onRerunFailed(run.runId)}
                            variant="ghost"
                            size="xs"
                            tooltip="Rerun failed branches"
                            aria-label={`Rerun the failed branches of run ${run.runId}`}
                          >
                            <RotateCcw className="h-4 w-4" />
                          </IconButton>
                        )}
                      {!isLive && (
                        <ActionMenu
                          label={`More actions for run ${run.runId.slice(0, 8)}`}
                          items={[
                            {
                              label: "Export JUnit XML",
                              icon: FileCode,
                              onSelect: () =>
                                void history.exportReport(run.runId, "junit"),
                            },
                            {
                              label: "Export HTML report",
                              icon: FileText,
                              onSelect: () =>
                                void history.exportReport(run.runId, "html"),
                            },
                            {
                              label: "Delete run…",
                              icon: Trash2,
                              intent: "error",
                              separatorBefore: true,
                              onSelect: () =>
                                history.requestDelete({
                                  kind: "run",
                                  runId: run.runId,
                                }),
                            },
                          ]}
                        />
                      )}
                    </>
                  }
                />
              );
            })}
          </RowList>
        </div>
      )}

      {nextCursor !== null && (
        <div className={`${gutter} py-3`}>
          <Button
            variant="secondary"
            size="sm"
            fullWidth
            loading={isLoading}
            onClick={history.loadMore}
          >
            Load more
          </Button>
        </div>
      )}

      <ConfirmDialog
        open={pendingDelete !== null}
        onClose={history.cancelDelete}
        onConfirm={() => void history.confirmDelete()}
        title={pendingIsClear ? "Clear run history" : "Delete run"}
        message={
          pendingIsClear
            ? "Delete every finished run of this workflow, with its results? Runs still in progress are kept. This cannot be undone."
            : "Delete this run and its results? This cannot be undone."
        }
        confirmLabel="Delete"
        intent="error"
      />
    </>
  );
}
