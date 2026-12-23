import { useEffect } from "react";
import { useLocation } from "react-router";
import { useShallow } from "zustand/react/shallow";
import useEnvironmentStore from "../stores/EnvironmentStore";
import useNavigationStore from "../stores/NavigationStore";
import useSidebarStore from "../stores/SidebarStore";
import { isHomeRoute } from "../utils/isHomeRoute";
import { isSettingsRoute } from "../utils/isSettingsRoute";
import { useNavigationSelection } from "./useNavigationControls";

/**
 * Keeps the shell's data and nav selection in step: the workspace's
 * environments are fetched once, a route that is not Settings drops the
 * Settings selection, and the selected section's list is loaded if it is empty.
 */
export function useShellNavSync(): void {
  const { navigationSelectedValue, setNavState } = useNavigationSelection();
  const location = useLocation();
  // One selector rather than three. The claim `useShallow` supports here is
  // narrow: the two actions in this object are stable references, so the
  // object identity changes exactly when `activeWorkspaceId` does — which is
  // the same re-render the three separate subscriptions produced. The other
  // stores above and below use separate selectors per consumer for exactly
  // this reason; do not merge them into one.
  const { refreshAll, activeWorkspaceId } = useSidebarStore(
    useShallow((state) => ({
      refreshAll: state.refreshAll,
      activeWorkspaceId: state.activeWorkspaceId,
    })),
  );

  useEffect(() => {
    const workspaceId = useSidebarStore.getState().activeWorkspaceId;
    if (workspaceId) {
      void useEnvironmentStore.getState().fetchEnvironments(workspaceId);
    }
  }, []);

  // Home and Settings are pages: leaving one hands the selection back to
  // Workflows, the section the canvas belongs to.
  useEffect(() => {
    // Read now, not from this render: a page that opened in the same commit (a
    // link from Home to a setting) has already claimed its own section.
    const selected = useNavigationStore.getState().selectedNavVal;
    const leftSettings =
      selected === "settings" && !isSettingsRoute(location.pathname);
    const leftHome = selected === "home" && !isHomeRoute(location.pathname);
    if (leftSettings || leftHome) setNavState("workflows");
  }, [location.pathname, navigationSelectedValue, setNavState]);

  useEffect(() => {
    const { workflows, allWorkflows } = useSidebarStore.getState();
    if (
      navigationSelectedValue === "workflows" ||
      navigationSelectedValue === "home"
    ) {
      if (workflows.length === 0) {
        void refreshAll("workflows");
      }
    } else if (navigationSelectedValue === "projects") {
      if (allWorkflows.length === 0) {
        void refreshAll("projects");
      }
    }
  }, [navigationSelectedValue, activeWorkspaceId, refreshAll]);
}
