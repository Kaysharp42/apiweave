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
 * `ListRow` selected plate. It renders no header of its own: the Runs tab
 * supplies the heading, the count line and the clear action.
 */
export function RunHistoryList({
  history,
  markedRunId,
  markedLabel,
  onSelectRun,
  onRerunFailed,
  headerExtra,
}: RunHistoryListProps) {
  const { runs, isLoading, error, pendingDelete, nextCursor } = history;

  // A stable callback, so the row is scrolled once when it mounts rather than
  // on every render that follows.
  const scrollIntoView = useCallback((el: HTMLElement | null) => {
    el?.scrollIntoView({ block: "center" });
  }, []);

  const pendingIsClear = pendingDelete?.kind === "clear";

  return (
    <>
      {runs.length > 0 && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 pt-4 pb-2"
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
        <div className={runs.length > 0 ? "pb-2" : "py-4"}>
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
          className={`@container transition-opacity ${isLoading ? "opacity-50" : "opacity-100"}`}
        >
          <RowList ariaLabel="Run history">
            {runs.map((run) => {
              const isMarked = run.runId === markedRunId;
              const isLive = LIVE_STATUSES.has(run.status);
              const status = RUN_STATUS_BADGE[run.status];
              const timestamp = new Date(run.createdAt).toLocaleString();
              const timeText = formatRunRelativeTime(run.createdAt);
              const duration = formatRunDuration(run.duration);
              return (
                <ListRow
                  key={run.runId}
                  selected={isMarked}
                  onSelect={() => onSelectRun(run)}
                  leading={
                    <>
                      <StatusBadge {...status} size="xs" />
                      {/* The badge and the time read as one name; the flex
                          gap alone is not text. Inside the slot, so hiding it
                          at a narrow width leaves no stray comma. */}
                      <span className="sr-only">, </span>
                    </>
                  }
                  // At the panel's narrow widths the badge would leave the
                  // date about 20px; it joins the meta line instead.
                  leadingClassName="hidden @[480px]:flex"
                  title={
                    <span
                      ref={isMarked ? scrollIntoView : undefined}
                      data-run-id={run.runId}
                      title={timestamp}
                    >
                      {timeText}
                    </span>
                  }
                  metaWrap
                  meta={
                    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      {/* The row is one sentence for assistive technology, so
                          the parts need text separators, not just flex gaps.
                          A separator lives inside its item so hiding the item
                          at a narrow width hides its comma too. */}
                      <span className="flex items-center @[480px]:hidden">
                        <span className="sr-only">, </span>
                        <StatusBadge {...status} size="xs" />
                      </span>
                      {isMarked && (
                        <>
                          <span className="sr-only">, </span>
                          <Badge variant="secondary" size="xs">
                            {markedLabel}
                          </Badge>
                        </>
                      )}
                      <span className="sr-only">, </span>
                      <span className="flex items-center gap-1">
                        <Timer className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{duration}</span>
                      </span>
                      {run.trigger && (
                        <>
                          <span className="sr-only">, </span>
                          <span className="flex items-center gap-1">
                            <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                            <span className="capitalize">{run.trigger}</span>
                          </span>
                        </>
                      )}
                      {run.resumeFromRunId && (
                        <>
                          <span className="sr-only">, </span>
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
                        </>
                      )}
                      {run.iteration && (
                        <>
                          <span className="sr-only">, </span>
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
                        </>
                      )}
                      {run.status === "failed" && run.failedNodeCount > 0 && (
                        <>
                          <span className="sr-only">, </span>
                          <span className="text-status-error">
                            {run.failedNodeCount} node
                            {run.failedNodeCount > 1 ? "s" : ""} failed
                          </span>
                        </>
                      )}
                    </span>
                  }
                  actions={
                    <>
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
        <div className="py-3">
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
