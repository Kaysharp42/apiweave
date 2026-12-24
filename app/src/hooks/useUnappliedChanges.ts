import { useEffect, useRef } from "react";
import { registerUnapplied } from "../stores/unappliedChanges";

/** Counts an editor's or a form's changes as unsaved work of the workspace. */
export function useUnappliedChanges(
  workspaceId: string | null | undefined,
  isUnapplied: () => boolean,
  /** See `UnappliedChanges`. */
  close?: {
    readonly workflowId?: string | null | undefined;
    readonly name?: () => string;
    readonly changed?: () => Promise<boolean>;
    readonly discard: () => void;
  },
): void {
  const latest = useRef({ isUnapplied, close });
  latest.current = { isUnapplied, close };
  const closable = close !== undefined;
  const workflowId = close?.workflowId ?? undefined;
  useEffect(() => {
    if (!workspaceId) return;
    return registerUnapplied({
      workspaceId,
      isUnapplied: () => latest.current.isUnapplied(),
      ...(closable && {
        close: {
          ...(workflowId !== undefined && { workflowId }),
          ...(latest.current.close?.name && {
            name: () => latest.current.close?.name?.() ?? "",
          }),
          ...(latest.current.close?.changed && {
            changed: () =>
              latest.current.close?.changed?.() ?? Promise.resolve(false),
          }),
          discard: () => latest.current.close?.discard(),
        },
      }),
    });
  }, [workspaceId, closable, workflowId]);
}
