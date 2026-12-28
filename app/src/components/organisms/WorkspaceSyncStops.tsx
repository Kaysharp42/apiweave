import { Notice } from "../molecules/Notice";
import { GitAuthorForm } from "./GitAuthorForm";
import type { WorkspaceSyncStopsProps } from "../../types";
import { appName } from "@shared/utils/appName";

/**
 * Where a new workspace's sync stopped, in its dialog: git needs to be told
 * who makes the commits, which the dialog asks for here; or anything else,
 * which Version history finishes.
 */
export function WorkspaceSyncStops({ sync, busy, onCommitAuthor }: WorkspaceSyncStopsProps) {
  return (
    <>
      {sync.awaitingAuthor !== null && (
        <div className="space-y-2 rounded-(--aw-radius-md) border border-border px-3 py-2">
          <p className="text-body text-text-secondary">
            The workspace is created and tracked. Tell git who is making its
            commits, and {appName()} creates the repository and connects it
            straight away.
          </p>
          {sync.authorError !== null && (
            <div role="alert" className="text-body text-status-error">
              {sync.authorError}
            </div>
          )}
          <GitAuthorForm busy={busy} onCommit={onCommitAuthor} />
        </div>
      )}

      {sync.unfinished !== null && (
        <div role="alert">
          <Notice tone="warning">{sync.unfinished.message}</Notice>
        </div>
      )}
    </>
  );
}
