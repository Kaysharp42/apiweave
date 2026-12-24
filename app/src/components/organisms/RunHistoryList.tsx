import { useCallback } from "react";
import type { ReactNode, Ref } from "react";
import {
  ClipboardList,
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
import type { RunSummary } from "@shared/types/RunSummary";
import { RUN_STATUS_BADGE } from "../../constants/runStatus";
import { formatRunDuration, formatRunRelativeTime } from "../../utils/formatRunTime";
import { formatRunIteration } from "../../utils/formatRunIteration";
import { hasRunFilm, isLiveRunStatus } from "../../utils/runViewFacts";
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
import type { RunHistoryListProps, UseRunHistoryResult } from "../../types";

/** One part of a row's meta line, with the separator a screen reader needs inside it. */
function MetaPart({ children }: { readonly children: ReactNode }) {
  return (
    <>
      <span className="sr-only">, </span>
      {children}
    </>
  );
}

function RunRowMeta({
  run,
  isMarked,
  markedLabel,
}: {
  readonly run: RunSummary;
  readonly isMarked: boolean;
  readonly markedLabel: string;
}) {
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {/* The row is one sentence for assistive technology, so
          the parts need text separators, not just flex gaps.
          A separator lives inside its item so hiding the item
          at a narrow width hides its comma too. */}
      <span className="flex items-center @[480px]:hidden">
        <span className="sr-only">, </span>
        <StatusBadge {...RUN_STATUS_BADGE[run.status]} size="xs" />
      </span>
      {isMarked && (
        <MetaPart>
          <Badge variant="secondary" size="xs">
            {markedLabel}
          </Badge>
        </MetaPart>
      )}
      <MetaPart>
        <span className="flex items-center gap-1">
          <Timer className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{formatRunDuration(run.duration)}</span>
        </span>
      </MetaPart>
      {run.trigger && (
        <MetaPart>
          <span className="flex items-center gap-1">
            <Zap className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="capitalize">{run.trigger}</span>
          </span>
        </MetaPart>
      )}
      {run.resumeFromRunId && (
        <MetaPart>
          <span
            className="flex items-center gap-1"
            title={`Reused results from run ${run.resumeFromRunId}`}
          >
            <CornerDownRight className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Rerun of {run.resumeFromRunId.slice(0, 8)}</span>
          </span>
        </MetaPart>
      )}
      {run.iteration && (
        <MetaPart>
          <span className="flex items-center gap-1">
            <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatRunIteration(run.iteration)}</span>
          </span>
        </MetaPart>
      )}
      {run.status === "failed" && run.failedNodeCount > 0 && (
        <MetaPart>
          <span className="text-status-error">
            {run.failedNodeCount} node
            {run.failedNodeCount > 1 ? "s" : ""} failed
          </span>
        </MetaPart>
      )}
    </span>
  );
}

function RunRowActions({
  run,
  history,
  onRerunFailed,
  onWatch,
}: {
  readonly run: RunSummary;
  readonly history: UseRunHistoryResult;
  readonly onRerunFailed: RunHistoryListProps["onRerunFailed"];
  readonly onWatch: RunHistoryListProps["onWatch"];
}) {
  return (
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
      {!isLiveRunStatus(run.status) && (
        <ActionMenu
          label={`More actions for run ${run.runId.slice(0, 8)}`}
          items={[
            ...(hasRunFilm(run)
              ? [
                  {
                    label: "Watch",
                    icon: Play,
                    onSelect: () => onWatch(run.runId),
                  },
                ]
              : []),
            {
              label: "Export JUnit XML",
              icon: FileCode,
              onSelect: () => void history.exportReport(run.runId, "junit"),
            },
            {
              label: "Export HTML report",
              icon: FileText,
              onSelect: () => void history.exportReport(run.runId, "html"),
            },
            {
              label: "Delete run…",
              icon: Trash2,
              intent: "error",
              separatorBefore: true,
              onSelect: () =>
                history.requestDelete({ kind: "run", runId: run.runId }),
            },
          ]}
        />
      )}
    </>
  );
}

function RunRow(props: {
  readonly run: RunSummary;
  readonly isMarked: boolean;
  readonly markedLabel: string;
  readonly scrollIntoView: Ref<HTMLSpanElement>;
  readonly history: UseRunHistoryResult;
  readonly onSelectRun: RunHistoryListProps["onSelectRun"];
  readonly onRerunFailed: RunHistoryListProps["onRerunFailed"];
  readonly onWatch: RunHistoryListProps["onWatch"];
}) {
  const { run, isMarked, markedLabel } = props;
  return (
    <ListRow
      selected={isMarked}
      onSelect={() => props.onSelectRun(run)}
      leading={
        <>
          <StatusBadge {...RUN_STATUS_BADGE[run.status]} size="xs" />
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
          ref={isMarked ? props.scrollIntoView : undefined}
          data-run-id={run.runId}
          title={new Date(run.createdAt).toLocaleString()}
        >
          {formatRunRelativeTime(run.createdAt)}
        </span>
      }
      metaWrap
      meta={<RunRowMeta run={run} isMarked={isMarked} markedLabel={markedLabel} />}
      actions={
        <RunRowActions
          run={run}
          history={props.history}
          onRerunFailed={props.onRerunFailed}
          onWatch={props.onWatch}
        />
      }
    />
  );
}

function RunHistoryCount({
  count,
  hasMore,
  extra,
}: {
  readonly count: number;
  readonly hasMore: boolean;
  readonly extra: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 pt-4 pb-2">
      <p className="text-xs text-text-secondary tabular-nums">
        {count}
        {hasMore ? "+" : ""} run
        {count !== 1 || hasMore ? "s" : ""}, newest first
      </p>
      {extra}
    </div>
  );
}

/** What the list shows in place of rows: the loading spinner, or the empty state unless a failed load explains it. */
function RunHistoryPlaceholder({
  isLoading,
  failed,
}: {
  readonly isLoading: boolean;
  readonly failed: boolean;
}) {
  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-12">
        <Spinner size="lg" />
        <p className="text-body text-text-secondary">Loading runs…</p>
      </div>
    );
  }
  // A failed load is not an empty history; the notice above says so.
  if (failed) return null;
  return (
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
  );
}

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
  onWatch,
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
        <RunHistoryCount
          count={runs.length}
          hasMore={nextCursor !== null}
          extra={headerExtra}
        />
      )}
      {error !== null && (
        <div className={runs.length > 0 ? "pb-2" : "py-4"}>
          <Notice tone="error">{error}</Notice>
        </div>
      )}
      {runs.length === 0 ? (
        <RunHistoryPlaceholder
          isLoading={isLoading}
          failed={error !== null}
        />
      ) : (
        <div
          className={`@container transition-opacity ${isLoading ? "opacity-50" : "opacity-100"}`}
        >
          <RowList ariaLabel="Run history">
            {runs.map((run) => (
              <RunRow
                key={run.runId}
                run={run}
                isMarked={run.runId === markedRunId}
                markedLabel={markedLabel}
                scrollIntoView={scrollIntoView}
                history={history}
                onSelectRun={onSelectRun}
                onRerunFailed={onRerunFailed}
                onWatch={onWatch}
              />
            ))}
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
