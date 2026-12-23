import { useCallback, useEffect, useRef, useState } from "react";
import type { RunOverviewMark } from "@shared/types/RunOverviewMark";
import type { RunWorkflowDetail } from "@shared/types/RunWorkflowDetail";
import { apiweave } from "../utils/apiweaveClient";
import type { UseRunWorkflowDetailResult } from "../types";

/** A strip's marks as a value: a new array holding the same marks is not news. */
function marksKeyOf(marks: readonly RunOverviewMark[]): string {
  return JSON.stringify(marks);
}

/**
 * One workflow's on-demand detail for its expanded Home row.
 *
 * The first load of a scope shows its spinner; a marks change refetches in
 * place so the detail stays on screen without a spinner flash. Changing the
 * workspace, workflow or environment drops the old detail and ignores late
 * answers from it, and only the newest request may write.
 */
export function useRunWorkflowDetail(
  workspaceId: string,
  workflowId: string,
  environmentId: string | null,
  marks: readonly RunOverviewMark[],
): UseRunWorkflowDetailResult {
  const [detail, setDetail] = useState<RunWorkflowDetail | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);

  const load = useCallback(async () => {
    const id = ++request.current;
    if (!workspaceId || !workflowId) {
      setDetail(null);
      setError(null);
      setIsLoading(false);
      return;
    }
    try {
      const next = await apiweave.runs.workflowDetail({
        workspaceId,
        workflowId,
        environmentId,
      });
      if (id !== request.current) return;
      setDetail(next);
      setError(null);
    } catch (err: unknown) {
      if (id !== request.current) return;
      setError(
        err instanceof Error && err.message
          ? err.message
          : "Failed to load workflow details.",
      );
    } finally {
      if (id === request.current) setIsLoading(false);
    }
  }, [workspaceId, workflowId, environmentId]);

  const reload = useCallback(() => {
    void load();
  }, [load]);

  const marksKey = marksKeyOf(marks);
  const latestMarksKey = useRef(marksKey);
  latestMarksKey.current = marksKey;
  const seenMarksKey = useRef(marksKey);

  useEffect(() => {
    // The scope fetch already answers for the marks this render carries.
    seenMarksKey.current = latestMarksKey.current;
    setDetail(null);
    setError(null);
    setIsLoading(true);
    void load();
  }, [load]);

  useEffect(() => {
    if (seenMarksKey.current === marksKey) return;
    seenMarksKey.current = marksKey;
    void load();
  }, [marksKey, load]);

  return { detail, isLoading, error, reload };
}
