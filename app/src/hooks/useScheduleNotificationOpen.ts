import { useEffect } from "react";
import { useNavigate } from "react-router";
import { onScheduleOpen } from "../utils/apiweaveClient";
import { useWorkspace } from "../contexts/WorkspaceContext";

/**
 * Open the project whose failed scheduled run the person clicked in the
 * system's notification, wherever they are in the app. Mounted once for the app
 * shell.
 */
export function useScheduleNotificationOpen(): void {
  const navigate = useNavigate();
  const orgSlug = useWorkspace().currentOrg?.slug ?? "personal";
  useEffect(
    () =>
      onScheduleOpen(({ workspaceSlug, projectId }) => {
        navigate(`/${orgSlug}/${workspaceSlug}/projects/${projectId}`);
      }),
    [navigate, orgSlug],
  );
}
