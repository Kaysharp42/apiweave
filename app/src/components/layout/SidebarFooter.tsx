import { useContext } from "react";
import { useNavigate, useParams } from "react-router";
import { BookOpen, Moon, Sun } from "lucide-react";
import { AppContext } from "../../contexts/AppContext";
import { IconButton } from "../atoms/IconButton";
import { useWorkspace } from "../../contexts/WorkspaceContext";
import { useWorkspaceGitStatus } from "../../hooks/useWorkspaceGitStatus";
import { GitAccountsMenu } from "./GitAccountsMenu";
import { GitSyncControl } from "./GitSyncControl";
import type { AppContextType } from "../../types/AppContextType";
import type { SidebarFooterProps } from "../../types";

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
 * workspace, and the theme and tutorials are app-wide. One feed for the two git
 * controls: the sync control says where the workspace stands, and the accounts
 * menu knows whose account it syncs as.
 *
 * In the rail (`collapsed`) the same controls stand one per row, icon-only,
 * each with a tooltip: collapsing the sidebar must never strand git sync, the
 * account menu, the theme or Tutorials.
 */
export function SidebarFooter({ collapsed }: SidebarFooterProps) {
  const { darkMode, themePreference, setThemePreference } = useContext(
    AppContext,
  ) as AppContextType;
  const nextTheme = darkMode ? "Light" : "Dark";
  const effectiveMode = darkMode ? "Dark" : "Light";
  const preferenceSuffix = themePreference === "system" ? " (system)" : "";
  const themeActionLabel = `Theme: ${effectiveMode}${preferenceSuffix} — switch to ${nextTheme}`;

  const navigate = useNavigate();
  const tutorialsPath = useTutorialsPath();
  const { currentWorkspace } = useWorkspace();
  const gitStatus = useWorkspaceGitStatus(
    currentWorkspace?.workspaceId ?? null,
  );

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

  const themeButton = (
    <IconButton
      tooltip={themeActionLabel}
      size="md"
      variant="secondary"
      onClick={() => setThemePreference(darkMode ? "light" : "dark")}
    >
      {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
    </IconButton>
  );

  if (collapsed) {
    return (
      <div className="flex shrink-0 flex-col items-center gap-1 border-t border-border p-2 dark:border-border-dark">
        <GitSyncControl feed={gitStatus} compact />
        <GitAccountsMenu status={gitStatus.status} />
        {themeButton}
        {tutorialsButton}
      </div>
    );
  }

  return (
    <div className="shrink-0 border-t border-border p-2 dark:border-border-dark">
      <div className="flex items-center gap-1">
        {tutorialsButton}
        {themeButton}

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
