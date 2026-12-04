import { useEffect, useState } from "react";
import { apiweave } from "../../utils/apiweaveClient";
import type { Workflow } from "../../types/Workflow";

/** The workspace's workflows a Call workflow node may target: every one but the workflow being edited. */
export function useCallableWorkflows(
  workspaceId: string,
  currentWorkflowId: string,
) {
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!workspaceId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    apiweave.workflows
      .list(workspaceId, true)
      .then((result) => {
        if (cancelled) return;
        setWorkflows(
          result.items.filter((w) => w.workflowId !== currentWorkflowId),
        );
        setLoadError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLoadError(
          err instanceof Error ? err.message : "Failed to load workflows",
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId, currentWorkflowId]);

  return { workflows, loading, loadError };
}
