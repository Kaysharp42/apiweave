import { useEffect, useState } from "react";
import { FileClock, RotateCcw } from "lucide-react";
import type { WorkflowNode } from "@shared/types/WorkflowNode";
import type { WorkflowRevision } from "@shared/types/WorkflowRevision";
import type { WorkflowRevisionSummary } from "@shared/types/WorkflowRevisionSummary";
import { apiweave } from "../../utils/apiweaveClient";
import { revisionDiff, revisionSourceLabel } from "../../utils/revisionDiff";
import { Button } from "../atoms/Button";
import { Spinner } from "../atoms/Spinner";
import { ConfirmDialog } from "../molecules/ConfirmDialog";
import { Modal } from "../molecules/Modal";
import { Notice } from "../molecules/Notice";
import type { VersionHistoryDialogProps } from "../../types/VersionHistoryDialogProps";
import { offers } from "../../utils/offers";

/** What a version is kept before, named for the writers this host has. */
const REPLACED_BY = offers("agents") ? "agent, import or sync" : "import or sync";

/**
 * A workflow's earlier versions — each the workflow just before a write
 * replaced it — with what restoring one would change, and the restore itself.
 * Restoring is undoable: it keeps the version it replaces like any other write.
 */
export function VersionHistoryDialog({
  workspaceId,
  workflowId,
  onClose,
  onRestore,
}: VersionHistoryDialogProps) {
  const [revisions, setRevisions] = useState<WorkflowRevisionSummary[] | null>(null);
  const [currentNodes, setCurrentNodes] = useState<readonly WorkflowNode[]>([]);
  const [selected, setSelected] = useState<WorkflowRevision | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      apiweave.workflows.listRevisions(workspaceId, workflowId),
      apiweave.workflows.get(workspaceId, workflowId),
    ])
      .then(([list, workflow]) => {
        if (cancelled) return;
        setRevisions(list);
        setCurrentNodes(workflow.nodes);
      })
      .catch(() => {
        if (!cancelled) setError("Could not load the version history.");
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId, workflowId]);

  const select = async (revisionId: string): Promise<void> => {
    setError(null);
    try {
      setSelected(await apiweave.workflows.getRevision(workspaceId, workflowId, revisionId));
    } catch {
      setError("Could not read that version.");
    }
  };

  const restore = async (): Promise<void> => {
    setConfirming(false);
    if (selected === null) return;
    setRestoring(true);
    try {
      await onRestore(selected.revisionId);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not restore that version.");
    } finally {
      setRestoring(false);
    }
  };

  const diff = selected ? revisionDiff(currentNodes, selected.snapshot.nodes) : null;

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Version history"
      footer={
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-text-secondary" aria-live="polite">
            {diff === null
              ? "Pick a version to see what restoring it changes."
              : `Restoring it: ${diff.added} node${diff.added === 1 ? "" : "s"} added, ${diff.removed} removed, ${diff.changed} changed.`}
          </p>
          <Button
            variant="primary"
            size="sm"
            icon={<RotateCcw className="w-3.5 h-3.5" />}
            disabled={selected === null}
            loading={restoring}
            onClick={() => setConfirming(true)}
          >
            Restore
          </Button>
        </div>
      }
    >
      <p className="px-5 pt-3 text-xs text-text-secondary">
        Each version is this workflow as it was just before a change replaced it. Versions stay on
        this computer and are never synced.
      </p>
      {error !== null && (
        <div className="px-5 py-2">
          <Notice tone="error">{error}</Notice>
        </div>
      )}
      {revisions === null ? (
        <p className="flex items-center justify-center gap-2 px-5 py-8 text-center text-body text-text-secondary">
          <Spinner size="sm" />
          Loading versions…
        </p>
      ) : revisions.length === 0 ? (
        <div className="flex flex-col items-center px-6 py-10 text-center">
          <FileClock className="mb-3 h-10 w-10 text-text-muted" aria-hidden="true" />
          <p className="text-body text-text-secondary">No earlier versions yet</p>
          <p className="text-xs text-text-secondary">
            A version is kept every few minutes while you edit, and before any {REPLACED_BY} change.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-0.5 px-3 py-2" role="listbox" aria-label="Versions">
          {revisions.map((revision) => (
            <Button
              key={revision.revisionId}
              variant="ghost"
              fullWidth
              role="option"
              aria-selected={selected?.revisionId === revision.revisionId}
              onClick={() => void select(revision.revisionId)}
              // `!`: the ghost variant's own `bg-transparent`, ink and
              // `justify-center` otherwise win, hiding the selection.
              className={`justify-between! px-3 py-2 text-left ${
                selected?.revisionId === revision.revisionId
                  ? "bg-surface-hover! text-text-primary!"
                  : ""
              }`}
            >
              <span className="min-w-0 truncate text-body">
                Before {revisionSourceLabel(revision.source)}
                <span className="ml-2 text-xs text-text-secondary">
                  {new Date(revision.createdAt).toLocaleString()}
                </span>
              </span>
              <span className="shrink-0 text-xs text-text-secondary">
                {revision.nodeCount} nodes · {revision.edgeCount} edges
              </span>
            </Button>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={() => void restore()}
        title="Restore this version"
        message="Replace the workflow with this version? Its current state is kept as a version, so you can restore it again."
        confirmLabel="Restore"
        intent="warning"
      />
    </Modal>
  );
}
