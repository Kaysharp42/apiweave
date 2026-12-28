import { FolderGit2 } from "lucide-react";
import { toast } from "sonner";
import type { CodeFolder } from "@shared/types/CodeFolder";
import useCodeFolderStore from "../../stores/CodeFolderStore";
import { errorText } from "../../utils/gitRemote";
import { Button } from "../atoms/Button";
import { offers } from "../../utils/offers";

interface CodeFolderHintProps {
  readonly workspaceId: string;
  /** `null` with none linked, `undefined` until known. */
  readonly folder: CodeFolder | null | undefined;
  /** The typed name is the code folder's branch. */
  readonly matches: boolean;
}

/** Under a new branch's name: where it came from, or how to link a folder. */
export function CodeFolderHint({
  workspaceId,
  folder,
  matches,
}: CodeFolderHintProps) {
  if (!offers("accounts")) return null;
  if (folder === null)
    return (
      <p className="flex flex-wrap items-center gap-x-2 text-xs text-text-secondary">
        Link your code folder to name branches after it.
        <Button
          variant="ghost"
          size="xs"
          onClick={() =>
            void useCodeFolderStore
              .getState()
              .choose(workspaceId)
              .catch((reason) => toast.error(errorText(reason)))
          }
        >
          Choose folder…
        </Button>
      </p>
    );
  if (folder === undefined || !matches) return null;
  return (
    <p className="flex items-start gap-2 rounded-(--aw-radius-md) bg-(--aw-branch-edge)/12 px-3 py-2 text-xs text-text-primary">
      <FolderGit2
        className="h-4 w-4 shrink-0 text-(--aw-branch-edge)"
        aria-hidden="true"
      />
      <span className="min-w-0">
        Same name as the branch open in{" "}
        <span className="font-mono break-all">{folder.folder}</span>
      </span>
    </p>
  );
}
