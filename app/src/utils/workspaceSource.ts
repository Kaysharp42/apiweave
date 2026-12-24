import { remoteHost } from "./gitErrorMessages";
import type { Workspace } from "../types/Workspace";

/**
 * Where a workspace lives, in the switcher's own words: its repository when it
 * has a remote (`owner/repo` on github.com, the host in front elsewhere).
 */
export function workspaceSource(
  workspace: Workspace,
  remoteUrl: string | null = null,
): string {
  if (remoteUrl === null)
    return workspace.isPersonal ? "Personal workspace" : "On this device";
  const host = remoteHost(remoteUrl);
  // A remote on a disk or a share: its last two folders name it.
  const path =
    host === null
      ? remoteUrl.split(/[\\/]+/).filter(Boolean).slice(-2).join("/")
      : remoteUrl
          .replace(/^[a-z][a-z+.-]*:\/\/[^/]*\/|^[^/:]*:/i, "")
          .replace(/^\/+|\/+$/g, "");
  const repository = path.replace(/\.git$/, "");
  return host === null || host === "github.com"
    ? repository
    : `${host}/${repository}`;
}
