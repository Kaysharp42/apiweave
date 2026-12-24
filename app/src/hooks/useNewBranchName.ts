import { useEffect, useState } from "react";
import { git } from "../utils/apiweaveClient";
import { sameBranch } from "../utils/codeBranchIn";
import { useCodeFolder } from "./useCodeFolder";

/**
 * A new branch's name and what it can start from. With no `name` given it
 * starts as the code folder's branch, when the workspace lacks that one.
 */
export function useNewBranchName(workspaceId: string, name: string) {
  // Null until the user types: the code's branch may still be on its way.
  const [typed, setTyped] = useState<string | null>(name === "" ? null : name);
  const [listed, setListed] = useState<readonly string[] | null>(null);
  const folder = useCodeFolder(workspaceId);
  const codeBranch = folder?.onMain === false ? folder.branch : null;
  const offered =
    listed !== null &&
    codeBranch !== null &&
    !listed.some((name) => sameBranch(name, codeBranch))
      ? codeBranch
      : "";
  const branch = typed ?? offered;

  useEffect(() => {
    let live = true;
    git
      .listBranches(workspaceId)
      .then((list) => {
        if (live) setListed(list.map((entry) => entry.name));
      })
      .catch(() => {
        // The open branch is still offered, and creating reports its own failure.
      });
    return () => {
      live = false;
    };
  }, [workspaceId]);

  return {
    branch,
    setBranch: setTyped,
    branches: listed ?? [],
    folder,
    matchesCode: branch === codeBranch,
  };
}
