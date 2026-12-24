import { useState } from "react";
import { Trash2 } from "lucide-react";
import useCanvasStore from "../stores/CanvasStore";
import { useWorkflow } from "../contexts/WorkflowContext";
import { useRunsPanelController } from "../hooks/useRunsPanelController";
import { Button } from "./atoms/Button";
import { RunFilmDialog } from "./organisms/RunFilmDialog";
import { RunHistoryList } from "./organisms/RunHistoryList";
import { RunView } from "./organisms/RunView";

function ClearHistoryButton({ onClick }: { readonly onClick: () => void }) {
  return (
    <Button
      variant="ghost"
      intent="error"
      size="xs"
      icon={<Trash2 className="h-3.5 w-3.5" />}
      onClick={onClick}
    >
      Clear history
    </Button>
  );
}

/**
 * The Runs tab: the run list and, on a row, one run's timeline beside the
 * canvas.
 *
 * Selecting a run hands it to the canvas through `openWorkflowRun` — the same
 * request the Call workflow and project-page jumps use — so the tab and the
 * canvas agree on what is shown. While the view is on the live run it keeps
 * following it (and each data-driven iteration); any other open run stays put.
 * The one exception is a rerun started from this view's own button: it follows
 * that new run as it starts. The list view never changes itself. A node row
 * frames its node on the canvas.
 *
 * It is chrome, not canvas: one scroll region, the shared `ListRow`, status map
 * and `RunTimeline`, and no accent wash (One Voice).
 */
export default function RunsPanel() {
  const { workflowId } = useWorkflow();
  const {
    history,
    record,
    facts,
    notice,
    shownRunId,
    viewRunId,
    headingRef,
    rootRef,
    handleConfirmDelete,
    handleSelectRun,
    handleBack,
    handleRerunFailed,
  } = useRunsPanelController(workflowId);
  const [watchedRunId, setWatchedRunId] = useState<string | null>(null);

  const clearHistory =
    history.runs.length > 0 ? (
      <ClearHistoryButton
        onClick={() => history.requestDelete({ kind: "clear" })}
      />
    ) : undefined;

  return (
    <section
      ref={rootRef}
      aria-label="Runs"
      tabIndex={-1}
      className="@container h-full overflow-y-auto p-3 focus-visible:outline-none"
    >
      {viewRunId === null ? (
        <RunHistoryList
          history={history}
          markedLabel="On canvas"
          {...(shownRunId !== null ? { markedRunId: shownRunId } : {})}
          onSelectRun={handleSelectRun}
          onRerunFailed={handleRerunFailed}
          onWatch={setWatchedRunId}
          {...(clearHistory !== undefined ? { headerExtra: clearHistory } : {})}
        />
      ) : (
        <RunView
          runId={viewRunId}
          workflowId={workflowId}
          facts={facts}
          record={record}
          history={history}
          headingRef={headingRef}
          notice={notice}
          onBack={handleBack}
          onRerunFailed={handleRerunFailed}
          onWatch={setWatchedRunId}
          onConfirmDelete={handleConfirmDelete}
        />
      )}
      <RunFilmDialog
        source={watchedRunId === null ? null : { kind: "run", id: watchedRunId }}
        onClose={() => setWatchedRunId(null)}
        onShowStep={(watchedWorkflowId, runId, nodeId) => {
          setWatchedRunId(null);
          const canvas = useCanvasStore.getState();
          if (shownRunId !== runId) canvas.openWorkflowRun(watchedWorkflowId, runId);
          canvas.focusNode(watchedWorkflowId, nodeId);
        }}
      />
    </section>
  );
}
