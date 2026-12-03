import { useEffect, useState } from "react";
import { apiweave } from "../utils/apiweaveClient";

/**
 * The name of a Call workflow node's target, for the canvas card and the node
 * editor's badge alike, so the two cannot disagree.
 *
 * A stored name wins. Otherwise the target's current name is looked up:
 * `undefined` while that is pending (or when there is no target to look up),
 * `null` once the target turns out not to exist.
 *
 * The answer is kept with the target it was asked for, so switching targets
 * never shows the previous target's name, not even for the frame before the
 * new lookup starts, and a late reply for an abandoned target is dropped.
 */
export function useCallWorkflowTargetName(
  workspaceId: string | null | undefined,
  targetWorkflowId: string | null | undefined,
  storedName: string | null | undefined,
): string | null | undefined {
  const [lookup, setLookup] = useState<{
    key: string;
    name: string | null;
  } | null>(null);
  const hasStoredName = typeof storedName === "string";
  const key =
    workspaceId && targetWorkflowId && !hasStoredName
      ? `${workspaceId}/${targetWorkflowId}`
      : null;

  useEffect(() => {
    if (!key || !workspaceId || !targetWorkflowId) return;
    let cancelled = false;
    apiweave.workflows
      .get(workspaceId, targetWorkflowId)
      .then((target) => {
        if (!cancelled) setLookup({ key, name: target.name });
      })
      .catch(() => {
        if (!cancelled) setLookup({ key, name: null });
      });
    return () => {
      cancelled = true;
    };
  }, [key, workspaceId, targetWorkflowId]);

  if (hasStoredName) return storedName;
  return key !== null && lookup?.key === key ? lookup.name : undefined;
}
