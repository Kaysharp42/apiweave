import { useRunRecord } from "../../hooks/useRunRecord";
import { RUN_STATUS_BADGE } from "../../constants/runStatus";
import { Modal } from "../molecules/Modal";
import { StatusBadge } from "../molecules/StatusBadge";
import { RunTimeline } from "./RunTimeline";
import type { RunTimelineProps } from "../../types";

/**
 * The run timeline modal: the shared `Modal` frame around `RunTimeline`.
 * The record fetch (and its cancel) lives in `useRunRecord`, so the Runs tab
 * can show the same body without the frame.
 */
export function RunTimelinePanel({
  isOpen,
  onClose,
  workspaceId,
  runId,
  nodeLabels,
}: RunTimelineProps) {
  const record = useRunRecord(
    isOpen ? workspaceId : null,
    isOpen ? runId : null,
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Run timeline"
      size="xl"
      headerExtra={
        record.run ? (
          <StatusBadge {...RUN_STATUS_BADGE[record.run.status]} size="xs" />
        ) : undefined
      }
    >
      <RunTimeline
        run={record.run}
        loading={record.loading}
        error={record.error}
        {...(nodeLabels !== undefined ? { nodeLabels } : {})}
      />
    </Modal>
  );
}
