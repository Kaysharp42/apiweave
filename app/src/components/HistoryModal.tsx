import { Trash2 } from "lucide-react";
import { useRunHistory } from "../hooks/useRunHistory";
import { Button } from "./atoms/Button";
import { Modal } from "./molecules/Modal";
import { RunHistoryList } from "./organisms/RunHistoryList";
import type { HistoryModalProps } from "../types";

/**
 * The run history modal: the shared `Modal` frame around `RunHistoryList`.
 * Selecting a run hands it to the canvas and closes; the list and its paging,
 * actions and delete confirmation live in the organism so the Runs tab can use
 * them beside the canvas instead.
 */
export default function HistoryModal({
  workflowId,
  workspaceId,
  highlightRunId,
  onClose,
  onSelectRun,
  onShowTimeline,
  onRerunFailed,
}: HistoryModalProps) {
  const history = useRunHistory(workspaceId, workflowId);

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Run history"
      size="md"
      headerExtra={
        history.runs.length > 0 && (
          <Button
            variant="ghost"
            intent="error"
            size="xs"
            icon={<Trash2 className="h-3.5 w-3.5" />}
            onClick={() => history.requestDelete({ kind: "clear" })}
          >
            Clear history
          </Button>
        )
      }
    >
      <RunHistoryList
        history={history}
        {...(highlightRunId !== undefined
          ? { markedRunId: highlightRunId }
          : {})}
        markedLabel="Linked run"
        onSelectRun={(run) => {
          onSelectRun(run);
          onClose();
        }}
        {...(onShowTimeline !== undefined ? { onShowTimeline } : {})}
        {...(onRerunFailed !== undefined
          ? {
              onRerunFailed: (runId: string) => {
                onRerunFailed(runId);
                onClose();
              },
            }
          : {})}
      />
    </Modal>
  );
}
