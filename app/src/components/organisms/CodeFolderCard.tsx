import { useState } from "react";
import type { CodeFolder } from "@shared/types/CodeFolder";
import useCodeFolderStore from "../../stores/CodeFolderStore";
import { useCodeFolder } from "../../hooks/useCodeFolder";
import { errorText } from "../../utils/gitRemote";
import { Button } from "../atoms/Button";
import { Card } from "../molecules/Card";
import { Notice } from "../molecules/Notice";
import { appName } from "@shared/utils/appName";

/** What the linked folder is on, or why that cannot be read. */
function FolderState({ folder }: { readonly folder: CodeFolder }) {
  if (folder.problem !== null)
    return (
      <Notice tone="warning">
        {folder.problem === "missing"
          ? "This folder cannot be reached."
          : "This folder is not in a git repository."}
      </Notice>
    );
  return (
    <p className="text-xs text-text-secondary">
      {folder.branch === null ? (
        "No branch is checked out there right now, as during a rebase."
      ) : (
        <>
          On branch{" "}
          <span className="font-mono break-all text-text-primary">
            {folder.branch}
          </span>
        </>
      )}
    </p>
  );
}

/** Version history settings: the folder of the user's code this workspace follows. */
export function CodeFolderCard({
  workspaceId,
}: {
  readonly workspaceId: string;
}) {
  const folder = useCodeFolder(workspaceId);
  const [error, setError] = useState<string | null>(null);

  const run = (action: (id: string) => Promise<void>): void => {
    setError(null);
    void action(workspaceId).catch((reason) => setError(errorText(reason)));
  };
  const { choose, unlink } = useCodeFolderStore.getState();

  return (
    <Card
      title="Code folder"
      description={`${appName()} only reads the folder's branch. An agent with no folder of its own starts here.`}
    >
      <div className="space-y-3">
        {error !== null && <Notice tone="error">{error}</Notice>}
        {folder != null && (
          <div className="space-y-1">
            <p className="font-mono text-body break-all text-text-primary">
              {folder.folder}
            </p>
            <FolderState folder={folder} />
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={folder === undefined}
            onClick={() => run(choose)}
          >
            {folder == null ? "Choose folder…" : "Change…"}
          </Button>
          {folder != null && (
            <Button variant="ghost" size="sm" onClick={() => run(unlink)}>
              Unlink
            </Button>
          )}
        </div>
      </div>
    </Card>
  );
}
