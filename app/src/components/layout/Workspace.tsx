import { useCallback, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import {
  TabBar,
  WORKSPACE_TABPANEL_ID,
  workspaceTabId,
} from "../organisms/TabBar";
import useWorkspaceDialogsStore from "../../stores/WorkspaceDialogsStore";
import { useWorkspaceTabs } from "../../hooks/useWorkspaceTabs";
import { useScopeContext } from "../../hooks/useScopeContext";
import { useWorkspace } from "../../contexts/WorkspaceContext";
import { useWorkspaceShortcuts } from "../../hooks/useWorkspaceShortcuts";
import { WorkspaceCanvasPane } from "./WorkspaceCanvasPane";
import type { WorkspaceProps } from "../../types";

function isWorkflowsPath(pathname: string): boolean {
  return pathname.endsWith("/workflows") || pathname.includes("/workflows/");
}

/**
 * The workspace screen: the tab bar and the active tab's canvas.
 *
 * Mounted once for the whole session by `MainLayout` — see the note there for
 * why the canvas outlives the route. With no tab open for the current workspace
 * there is nothing to show, so the workflows route sends the user to Home.
 */
export function Workspace({ active = true }: WorkspaceProps) {
  // The lazy boundary keeps the canvas out of the launch chunk, not out of the
  // session: this is the screen the shell exists to show, so fetch it once the
  // shell has mounted rather than making the first workflow click wait for it.
  useEffect(() => {
    void import("../WorkflowCanvas");
  }, []);

  const navigate = useNavigate();
  const location = useLocation();
  const { workspaceSlug, isReady: isScopeReady } = useScopeContext();
  const orgSlug = useWorkspace().currentOrg?.slug ?? "personal";
  // This workspace's tabs only. Tabs opened before a workspace switch stay in
  // the store so switching back restores them, and rendering one under the new
  // workspace would pair that workspace's id with the previous workspace's
  // workflow in every scoped call the canvas and its toolbar make.
  const { activeTab } = useWorkspaceTabs();
  const showNewWorkflowPrompt = useWorkspaceDialogsStore(
    (state) => state.showNewWorkflowPrompt,
  );

  const [showVariablesPanel, setShowVariablesPanel] = useState(false);
  const [activePanelTab, setActivePanelTab] = useState("variables");

  const handleNewWorkflow = useCallback(() => {
    showNewWorkflowPrompt();
  }, [showNewWorkflowPrompt]);

  useEffect(() => {
    if (!active || !isScopeReady || activeTab || !workspaceSlug) return;
    if (!isWorkflowsPath(location.pathname)) return;
    navigate(`/${orgSlug}/${workspaceSlug}/home`, { replace: true });
  }, [
    orgSlug,
    active,
    activeTab,
    isScopeReady,
    location.pathname,
    navigate,
    workspaceSlug,
  ]);

  useWorkspaceShortcuts(active, handleNewWorkflow);

  return (
    <div className="flex flex-col h-full min-h-0 bg-surface">
      <TabBar />

      <div
        className="flex-1 min-h-0 overflow-hidden flex flex-col relative"
        {...(activeTab && {
          id: WORKSPACE_TABPANEL_ID,
          role: "tabpanel",
          "aria-labelledby": workspaceTabId(activeTab.id),
        })}
      >
        {activeTab && (
          <WorkspaceCanvasPane
            tab={activeTab}
            showVariablesPanel={showVariablesPanel}
            onShowVariablesPanel={setShowVariablesPanel}
            activePanelTab={activePanelTab}
            onActivePanelTabChange={setActivePanelTab}
          />
        )}
      </div>
    </div>
  );
}
