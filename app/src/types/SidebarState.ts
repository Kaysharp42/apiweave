import type { Workflow } from "./Workflow";
import type { WorkflowListItem } from "./WorkflowListItem";
import type { Project } from "./Project";

export interface SidebarState {
  workflows: WorkflowListItem[];
  allWorkflows: WorkflowListItem[];
  /** Workspace-scoped projects (fetched from /api/workspaces/{id}/projects). */
  projects: Project[];
  isRefreshing: boolean;
  /** The last read of the workflows failed, so an empty list says nothing about what there is. */
  workflowsFailed: boolean;
  /** The same for the projects. */
  projectsFailed: boolean;
  searchQuery: string;
  workflowVersion: number;
  projectVersion: number;
  /** Currently active workspace ID for scoped fetching. */
  activeWorkspaceId: string | null;
  setSearchQuery: (q: string) => void;
  signalWorkflowsRefresh: () => void;
  /**
   * Merge the row projected from one authoritative workflow into the cached
   * lists in place. A live
   * canvas update only needs the row it changed — a full refetch here would
   * replace the visible list on every applied snapshot.
   * Falls back to the refresh signal only when the change moves the row into a
   * list it is not cached in, which no in-place edit can position.
   */
  applyWorkflowChange: (workflow: Workflow) => void;
  signalProjectsRefresh: () => void;
  setActiveWorkspaceId: (workspaceId: string | null) => void;
  fetchWorkflows: () => Promise<void>;
  fetchAllWorkflows: () => Promise<void>;
  fetchProjects: () => Promise<void>;
  refreshAll: (selectedNav: string) => Promise<void>;
  setIsRefreshing: (v: boolean) => void;
}
