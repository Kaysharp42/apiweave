import { useState, useEffect, useCallback } from "react";
import {
  ClipboardList,
  Timer,
  Zap,
  Activity,
  Trash2,
  FileCode,
  FileText,
  FileSpreadsheet,
  RotateCcw,
  CornerDownRight,
} from "lucide-react";
import type { ReportFormat } from "@shared/types/ReportFormat";
import type { RunSummary } from "@shared/types/RunSummary";
import { apiweave } from "../utils/apiweaveClient";
import { downloadReport } from "../utils/downloadFile";
import { RUN_STATUS_BADGE } from "../constants/runStatus";
import { IconButton } from "./atoms/IconButton";
import { Button } from "./atoms/Button";
import { Spinner } from "./atoms/Spinner";
import { Badge } from "./atoms/Badge";
import { ActionMenu } from "./molecules/ActionMenu";
import { ConfirmDialog } from "./molecules/ConfirmDialog";
import { EmptyState } from "./molecules/EmptyState";
import { ListRow } from "./molecules/ListRow";
import { Modal } from "./molecules/Modal";
import { Notice } from "./molecules/Notice";
import { RowList } from "./molecules/RowList";
import { StatusBadge } from "./molecules/StatusBadge";
import type { HistoryModalProps } from "../types";

const PAGE_SIZE = 20;
const LIVE_STATUSES: ReadonlySet<RunSummary["status"]> = new Set([
  "pending",
  "running",
]);

type PendingDelete = { kind: "run"; runId: string } | { kind: "clear" };

export default function HistoryModal({
  workflowId,
  workspaceId,
  highlightRunId,
  onClose,
  onSelectRun,
  onShowTimeline,
  onRerunFailed,
}: HistoryModalProps) {
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(
    null,
  );

  // History rows are summaries — status, timing, failure counts. The full run,
  // node results and bodies included, is fetched only when one is opened.
  const fetchRunHistory = useCallback(
    async (cursor?: string) => {
      setIsLoading(true);
      setError(null);
      try {
        const page = await apiweave.runs.history({
          workspaceId,
          workflowId,
          limit: PAGE_SIZE,
          ...(cursor !== undefined ? { cursor } : {}),
        });
        setRuns((current) =>
          cursor === undefined ? page.items : [...current, ...page.items],
        );
        setNextCursor(page.nextCursor);
      } catch {
        setError("Could not load run history.");
      } finally {
        setIsLoading(false);
      }
    },
    [workspaceId, workflowId],
  );

  useEffect(() => {
    void fetchRunHistory();
  }, [fetchRunHistory]);

  // A stable callback, so the row is scrolled once when it mounts rather than
  // on every render that follows.
  const scrollIntoView = useCallback((el: HTMLElement | null) => {
    el?.scrollIntoView({ block: "center" });
  }, []);

  const handleRunClick = (run: RunSummary) => {
    onSelectRun(run);
    onClose();
  };

  const confirmDelete = async () => {
    const target = pendingDelete;
    setPendingDelete(null);
    if (target === null) return;
    try {
      if (target.kind === "run") {
        await apiweave.runs.delete(workspaceId, target.runId);
      } else {
        await apiweave.runs.clearHistory(workspaceId, workflowId);
      }
    } catch {
      setError("Could not delete run history.");
      return;
    }
    // Deleting changes the history, so any cursor already issued is stale.
    await fetchRunHistory();
  };

  // Built from the stored, masked run on demand; nothing is kept on disk.
  const exportReport = async (runId: string, format: ReportFormat) => {
    try {
      const report = await apiweave.runs.report(workspaceId, runId, format);
      downloadReport(`apiweave-run-${runId}`, format, report);
    } catch {
      setError("Could not export the run report.");
    }
  };

  const formatDate = (dateString: string): string => {
    const date = new Date(dateString);
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);

    if (diffMins < 1) return "Just now";
    if (diffMins < 60)
      return `${diffMins} minute${diffMins > 1 ? "s" : ""} ago`;
    if (diffHours < 24)
      return `${diffHours} hour${diffHours > 1 ? "s" : ""} ago`;
    if (diffDays < 7) return `${diffDays} day${diffDays > 1 ? "s" : ""} ago`;

    return date.toLocaleDateString() + " " + date.toLocaleTimeString();
  };

  const formatDuration = (duration: number | null | undefined): string => {
    if (!duration) return "--";
    if (duration < 1000) return `${duration}ms`;
    return `${(duration / 1000).toFixed(2)}s`;
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Run history"
      size="md"
      headerExtra={
        runs.length > 0 && (
          <Button
            variant="ghost"
            intent="error"
            size="xs"
            icon={<Trash2 className="h-3.5 w-3.5" />}
            onClick={() => setPendingDelete({ kind: "clear" })}
          >
            Clear history
          </Button>
        )
      }
      footer={
        nextCursor !== null && (
          <Button
            variant="secondary"
            size="sm"
            fullWidth
            loading={isLoading}
            onClick={() => void fetchRunHistory(nextCursor)}
          >
            Load more
          </Button>
        )
      }
    >
      {runs.length > 0 && (
        <p className="px-5 pt-4 pb-2 text-xs text-text-secondary tabular-nums">
          {runs.length}
          {nextCursor !== null ? "+" : ""} run
          {runs.length !== 1 || nextCursor !== null ? "s" : ""}, newest first
        </p>
      )}
      {error !== null && (
        <div className={`px-5 ${runs.length > 0 ? "pb-2" : "py-4"}`}>
          <Notice tone="error">{error}</Notice>
        </div>
      )}
      {isLoading && runs.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 py-12">
          <Spinner size="lg" />
          <p className="text-body text-text-secondary">Loading history…</p>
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
              const isHighlighted = run.runId === highlightRunId;
              const isLive = LIVE_STATUSES.has(run.status);
              return (
                <ListRow
                  key={run.runId}
                  selected={isHighlighted}
                  onSelect={() => handleRunClick(run)}
                  leading={
                    // A fixed column, so the dates line up whatever the badge.
                    <span className="flex w-24">
                      <StatusBadge
                        {...RUN_STATUS_BADGE[run.status]}
                        size="xs"
                      />
                    </span>
                  }
                  title={
                    <span
                      ref={isHighlighted ? scrollIntoView : undefined}
                      title={new Date(run.createdAt).toLocaleString()}
                    >
                      {formatDate(run.createdAt)}
                    </span>
                  }
                  badges={
                    isHighlighted ? (
                      <Badge variant="secondary" size="xs">
                        Linked run
                      </Badge>
                    ) : undefined
                  }
                  metaWrap
                  meta={
                    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="flex items-center gap-1">
                        <Timer className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{formatDuration(run.duration)}</span>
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
                            onClick={() => {
                              onRerunFailed(run.runId);
                              onClose();
                            }}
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
                                void exportReport(run.runId, "junit"),
                            },
                            {
                              label: "Export HTML report",
                              icon: FileText,
                              onSelect: () =>
                                void exportReport(run.runId, "html"),
                            },
                            {
                              label: "Delete run…",
                              icon: Trash2,
                              intent: "error",
                              separatorBefore: true,
                              onSelect: () =>
                                setPendingDelete({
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

      <ConfirmDialog
        open={pendingDelete !== null}
        onClose={() => setPendingDelete(null)}
        onConfirm={() => void confirmDelete()}
        title={
          pendingDelete?.kind === "clear" ? "Clear run history" : "Delete run"
        }
        message={
          pendingDelete?.kind === "clear"
            ? "Delete every finished run of this workflow, with its results? Runs still in progress are kept. This cannot be undone."
            : "Delete this run and its results? This cannot be undone."
        }
        confirmLabel="Delete"
        intent="error"
      />
    </Modal>
  );
}
