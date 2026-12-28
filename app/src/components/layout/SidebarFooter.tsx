import { useNavigate, useParams } from "react-router";
import { BookOpen, Info } from "lucide-react";
import { Button } from "../atoms/Button";
import { IconButton } from "../atoms/IconButton";
import { useWorkspace } from "../../contexts/WorkspaceContext";
import { useWorkspaceGitStatus } from "../../hooks/useWorkspaceGitStatus";
import { openAbout } from "../../stores/AboutStore";
import { GitAccountsMenu } from "./GitAccountsMenu";
import { GitSyncControl } from "./GitSyncControl";
import { ThemeMenu } from "./ThemeMenu";
import type { SidebarFooterProps } from "../../types";
import { appName } from "@shared/utils/appName";

/** The tutorials link's destination, from the current org/workspace or the
 * route params, falling back to "personal" for either. */
function useTutorialsPath() {
  const params = useParams<{ orgSlug?: string; workspaceSlug?: string }>();
  const { currentOrg, currentWorkspace } = useWorkspace();
  const orgSlug = currentOrg?.slug ?? params.orgSlug ?? "personal";
  const workspaceSlug =
    currentWorkspace?.slug ?? params.workspaceSlug ?? "personal";
  return `/${orgSlug}/${workspaceSlug}/tutorials`;
}

/**
 * The sidebar's footer: the app-wide controls that used to sit in the top bar.
 *
 * They live here, under the workspace and its list, because none of them act on
 * the thing the canvas is showing — the sync state and account belong to the
 * workspace, and the theme, the version and tutorials are app-wide. One feed
 * for the two git controls: the sync control says where the workspace stands,
 * and the accounts menu knows whose account it syncs as.
 *
 * In the rail (`collapsed`) the same controls stand one per row, icon-only,
 * each with a tooltip: collapsing the sidebar must never strand git sync, the
 * account menu, the theme, About or Tutorials.
 */
export function SidebarFooter({ collapsed }: SidebarFooterProps) {
  const navigate = useNavigate();
  const tutorialsPath = useTutorialsPath();
  const { currentWorkspace } = useWorkspace();
  const gitStatus = useWorkspaceGitStatus(
    currentWorkspace?.workspaceId ?? null,
  );
  const appVersion = import.meta.env.VITE_APP_VERSION ?? "0.0.0";

  const tutorialsButton = (
    <IconButton
      tooltip="Tutorials"
      size="md"
      variant="secondary"
      onClick={() => navigate(tutorialsPath)}
    >
      <BookOpen className="h-4 w-4" />
    </IconButton>
  );

  if (collapsed) {
    return (
      <div className="flex shrink-0 flex-col items-center gap-1 border-t border-border p-2">
        <GitSyncControl feed={gitStatus} compact />
        <GitAccountsMenu status={gitStatus.status} />
        <ThemeMenu />
        {tutorialsButton}
        <IconButton
          tooltip={`About ${appName()} (v${appVersion})`}
          size="md"
          variant="secondary"
          onClick={openAbout}
        >
          <Info className="h-4 w-4" aria-hidden="true" />
        </IconButton>
      </div>
    );
  }

  return (
    <div className="shrink-0 border-t border-border p-2">
      <div className="flex items-center gap-1">
        {tutorialsButton}
        <ThemeMenu />

        {/* The version is the way into About, and it is the one piece of
            self-description the sidebar carries. The name leads with the
            visible text so speech input can target what is on screen. */}
        <Button
          variant="ghost"
          size="xs"
          className="font-mono text-2xs"
          aria-label={`v${appVersion}, About ${appName()}`}
          onClick={openAbout}
        >
          v{appVersion}
        </Button>

        <div className="ml-auto">
          <GitAccountsMenu status={gitStatus.status} />
        </div>
      </div>

      <div className="mt-1.5 flex min-w-0">
        <GitSyncControl feed={gitStatus} />
      </div>
    </div>
  );
}
