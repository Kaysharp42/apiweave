import { ArrowLeft } from "lucide-react";
import { useTabNodeLabels } from "../../hooks/useRunsPanelView";
import useCanvasStore from "../../stores/CanvasStore";
import type { RunViewProps } from "../../types";
import { Button } from "../atoms/Button";
import { ConfirmDialog } from "../molecules/ConfirmDialog";
import { Notice } from "../molecules/Notice";
import { RunWaitingLine } from "../molecules/RunWaitingLine";
import { RunTimeline } from "./RunTimeline";
import { RunViewHeader } from "./RunViewHeader";

/** The Runs tab's view of one run, beside the canvas. */
export function RunView(props: RunViewProps) {
  const { runId, workflowId, facts, record, history } = props;
  const nodeLabels = useTabNodeLabels(workflowId);
  const fullRun = record.run;

  return (
    <div className="space-y-3">
      <Button
        variant="ghost"
        size="xs"
        icon={<ArrowLeft className="h-3.5 w-3.5" />}
        onClick={props.onBack}
      >
        All runs
      </Button>

      <RunViewHeader
        runId={runId}
        facts={facts}
        headingRef={props.headingRef}
        onRerunFailed={props.onRerunFailed}
        onWatch={props.onWatch}
        onExport={(id, format) => void history.exportReport(id, format)}
        onRequestDelete={(id) =>
          history.requestDelete({ kind: "run", runId: id })
        }
      />

      {/* A failed export or delete from the header above; the list's
          notice is unmounted while this view is open. */}
      {history.error !== null && <Notice tone="error">{history.error}</Notice>}

      {props.notice !== null && <Notice tone="info">{props.notice}</Notice>}

      <RunWaitingLine waitingFor={fullRun?.waitingFor ?? null} className="empty:hidden" />

      <RunTimeline
        run={fullRun}
        // The first frame of a new run has no record yet and the effect
        // that starts its fetch has not run; show the spinner, not an
        // empty timeline.
        loading={record.loading || (fullRun === null && record.error === null)}
        error={record.error}
        onRetry={record.retry}
        nodeLabels={nodeLabels}
        onRowSelect={(nodeId) => {
          if (workflowId) {
            useCanvasStore.getState().focusNode(workflowId, nodeId);
          }
        }}
        className=""
      />

      {/* The list's dialog lives in `RunHistoryList`, which is unmounted
          here; the run view's own Delete run… still needs one. */}
      <ConfirmDialog
        open={history.pendingDelete?.kind === "run"}
        onClose={history.cancelDelete}
        onConfirm={() => void props.onConfirmDelete()}
        title="Delete run"
        message="Delete this run and its results? This cannot be undone."
        confirmLabel="Delete"
        intent="error"
      />
    </div>
  );
}
