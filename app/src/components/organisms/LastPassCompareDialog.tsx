import { useEffect, useRef, useState } from "react";
import type { WorkflowRevision } from "@shared/types/WorkflowRevision";
import type { WorkflowRevisionSummary } from "@shared/types/WorkflowRevisionSummary";
import { Badge } from "../atoms/Badge";
import { Button } from "../atoms/Button";
import { Spinner } from "../atoms/Spinner";
import { TruncatedText } from "../atoms/TruncatedText";
import { Modal } from "../molecules/Modal";
import { Notice } from "../molecules/Notice";
import { apiweave } from "../../utils/apiweaveClient";
import { edgesChanged, lastPassedVersion, nodeChanges } from "../../utils/lastPassCompare";
import { formatRunClock } from "../../utils/runOverviewText";
import { editSourceLabel } from "../../utils/runWorkflowDetailText";
import type { LastPassCompareDialogProps, LastPassComparison, NodeChange } from "../../types";

const KIND_BADGE: Record<NodeChange["kind"], { readonly label: string; readonly variant: "success" | "error" | "warning" }> = {
  added: { label: "Added", variant: "success" },
  removed: { label: "Removed", variant: "error" },
  changed: { label: "Changed", variant: "warning" },
};

/** The writers of the versions kept since a rev, newest last, each named once. */
function editorsSince(revisions: readonly WorkflowRevisionSummary[], rev: number): string[] {
  const names = [...revisions]
    .filter((revision) => revision.workflowRev >= rev)
    .sort((left, right) => left.workflowRev - right.workflowRev)
    .map((revision) => editSourceLabel(revision.source))
    .filter((name): name is string => name !== null);
  return [...new Set(names)];
}

/** Why there is nothing to compare with, given how many earlier runs were searched. */
function noPassSentence(searched: number): string {
  if (searched === 0) return "There is no earlier run to compare with.";
  return `None of the ${searched === 1 ? "run" : `${searched} runs`} before this one passed, so there is no passing version to compare with.`;
}

/** What the dialog says above the list: which version it compares, and how sure that is. */
function versionSentence(comparison: LastPassComparison): string {
  const { version, editors } = comparison;
  const by = editors.length === 0 ? "" : ` Edited since by ${editors.join(", ")}.`;
  switch (version.kind) {
    case "none":
      return noPassSentence(version.searched);
    case "unknown":
      return `It last passed at ${formatRunClock(version.pass.at)}, before runs recorded which version they used.`;
    case "current":
      return `Not edited since it last passed at ${formatRunClock(version.pass.at)}. The change is outside the workflow: the environment, a secret, or the API itself.`;
    case "lost":
      return `It last passed at ${formatRunClock(version.pass.at)}, and no version from then was kept.${by}`;
    case "kept":
      return version.exact
        ? `The version that passed at ${formatRunClock(version.pass.at)}, against the workflow now.${by}`
        : `The version from ${formatRunClock(version.pass.at)} was not kept; this is the closest one kept after it, from ${formatRunClock(version.revision.createdAt)}, against the workflow now.${by}`;
  }
}

/**
 * What changed in a workflow since its last pass before a failed run: each
 * node added, removed or changed (and which of its settings), and whether its
 * connections changed. A version a run used is always kept; others only every few minutes, and old ones are pruned, so the
 * dialog says when it compares the closest kept version rather than the exact
 * one, and when the workflow was not edited at all.
 */
export function LastPassCompareDialog({ workspaceId, workflowId, workflowName, marks, runId, onClose }: LastPassCompareDialogProps) {
  const [comparison, setComparison] = useState<LastPassComparison | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Read once: the comparison is for the run the dialog was opened on, not for every live refresh of the strip.
  const marksAtOpen = useRef(marks);

  useEffect(() => {
    let cancelled = false;
    const load = async (): Promise<LastPassComparison> => {
      const [revisions, workflow] = await Promise.all([
        apiweave.workflows.listRevisions(workspaceId, workflowId),
        apiweave.workflows.get(workspaceId, workflowId),
      ]);
      const version = lastPassedVersion(marksAtOpen.current, runId, revisions, workflow.rev);
      const editors = version.kind === "lost" || version.kind === "kept" ? editorsSince(revisions, version.pass.workflowRev ?? 0) : [];
      if (version.kind !== "kept") return { version, editors, changes: null, connectionsChanged: false };
      const then: WorkflowRevision = await apiweave.workflows.getRevision(workspaceId, workflowId, version.revision.revisionId);
      return {
        version,
        editors,
        changes: nodeChanges(then.snapshot.nodes, workflow.nodes),
        connectionsChanged: edgesChanged(then.snapshot.edges, workflow.edges),
      };
    };
    load()
      .then((next) => {
        if (!cancelled) setComparison(next);
      })
      .catch(() => {
        if (!cancelled) setError("Could not read this workflow's versions.");
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId, workflowId, runId]);

  const nothingChanged = comparison?.changes !== null && comparison?.changes?.length === 0 && !comparison.connectionsChanged;

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={`${workflowName}: changes since the last pass`}
      footer={
        <div className="flex justify-end">
          <Button variant="secondary" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      }
    >
      <div className="space-y-3 px-5 py-4">
        {error !== null && <Notice tone="error">{error}</Notice>}
        {comparison === null && error === null && (
          <p className="flex items-center justify-center gap-2 py-6 text-body text-text-secondary">
            <Spinner size="sm" />
            Reading versions…
          </p>
        )}
        {comparison !== null && (
          <>
            <p className="text-body text-text-secondary">{versionSentence(comparison)}</p>
            {nothingChanged && <p className="text-body text-text-secondary">No node or connection differs between the two.</p>}
            {comparison.changes !== null && comparison.changes.length > 0 && (
              <ul aria-label="Changed nodes" className="divide-y divide-border rounded-(--aw-radius-md) border border-border">
                {comparison.changes.map((change) => (
                  <li key={change.nodeId} className="flex items-center gap-3 px-3 py-2">
                    <Badge variant={KIND_BADGE[change.kind].variant} size="xs">
                      {KIND_BADGE[change.kind].label}
                    </Badge>
                    <TruncatedText className="text-body text-text-primary">{change.name}</TruncatedText>
                    {change.fields.length > 0 && (
                      <span className="ml-auto flex min-w-0 max-w-1/2">
                        <TruncatedText className="font-mono text-xs text-text-muted">{change.fields.join(", ")}</TruncatedText>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {comparison.connectionsChanged && <p className="text-body text-text-secondary">The connections between nodes changed too.</p>}
            {comparison.version.kind === "kept" && (
              <p className="text-xs text-text-muted">To go back to that version, open the workflow and use Version history.</p>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
