import { useCallback } from "react";
import { toast } from "sonner";
import { projectOrder } from "@shared/order/project_order";
import { inSavedOrder } from "@shared/order/saved_order";
import useNavigationStore from "../stores/NavigationStore";
import useSidebarStore from "../stores/SidebarStore";
import type { SidebarState } from "../types/SidebarState";
import { apiweave } from "../utils/apiweaveClient";
import { getLogger } from "../utils/logger";

const orderLog = getLogger("useSidebarOrder");

/**
 * Saves the order of the sidebar's lists. The row moves at once; if the write
 * fails, the list is read again and the user is told.
 */
export function useSidebarOrder(workspaceId: string | null) {
  const save = useCallback(
    async (
      show: (state: SidebarState) => Partial<SidebarState>,
      write: (workspaceId: string) => Promise<unknown>,
    ) => {
      if (!workspaceId) return;
      useSidebarStore.setState(show);
      try {
        await write(workspaceId);
      } catch (error) {
        orderLog.error("Error saving the order:", error);
        toast.error("The new order could not be saved.");
        void useSidebarStore
          .getState()
          .refreshAll(useNavigationStore.getState().selectedNavVal);
      }
    },
    [workspaceId],
  );

  const reorderProjects = useCallback(
    (ids: string[]) =>
      void save(
        ({ projects }) => ({
          projects: inSavedOrder(projects, ids, (p) => p.collectionId),
        }),
        (ws) => apiweave.projects.reorder(ws, ids),
      ),
    [save],
  );

  const reorderWorkflows = useCallback(
    (ids: string[]) =>
      void save(
        ({ workflows }) => ({
          workflows: inSavedOrder(workflows, ids, (w) => w.workflowId),
        }),
        (ws) => apiweave.workflows.reorder(ws, ids),
      ),
    [save],
  );

  const reorderProjectWorkflows = useCallback(
    (projectId: string, ids: string[]) =>
      void save(
        ({ projects, allWorkflows }) => ({
          projects: projects.map((project) => {
            if (project.collectionId !== projectId) return project;
            const members = allWorkflows.filter(
              (w) => w.collectionId === projectId,
            );
            const rows = inSavedOrder(
              projectOrder(project, members),
              ids,
              (row) => row.workflowId,
            );
            return {
              ...project,
              workflowOrder: rows.map((row, order) => ({ ...row, order })),
            };
          }),
        }),
        (ws) => apiweave.projects.reorderWorkflows(ws, projectId, ids),
      ),
    [save],
  );

  return { reorderProjects, reorderWorkflows, reorderProjectWorkflows };
}
