import { useState, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import CollectionManager from "../CollectionManager";
import AgentsManager from "../AgentsManager";
import { SidebarHead } from "./SidebarHead";
import { SidebarNav } from "./SidebarNav";
import { SidebarHeader } from "./SidebarHeader";
import { SidebarFooter } from "./SidebarFooter";
import { WorkspaceRailButton } from "../organisms/WorkspaceRailButton";
import { WorkflowList } from "./sidebar/WorkflowList";
import { ProjectList } from "./sidebar/ProjectList";
import { SettingsContent } from "./sidebar/SettingsContent";
import WorkflowExportImport from "../WorkflowExportImport";
import CollectionExportImport from "../CollectionExportImport";
import { ConfirmDialog } from "../molecules/ConfirmDialog";
import { ProjectDeleteDialog } from "../molecules/ProjectDeleteDialog";
import { PromptDialog } from "../molecules/PromptDialog";
import { SidebarRowDialogs } from "./sidebar/SidebarRowDialogs";
import { SidebarScrollPanel } from "./sidebar/SidebarScrollPanel";
import useSidebarStore from "../../stores/SidebarStore";
import useEnvironmentStore from "../../stores/EnvironmentStore";
import useTabStore from "../../stores/TabStore";
import { apiweave } from "../../utils/apiweaveClient";
import { createBlankWorkflow } from "../../utils/createBlankWorkflow";
import type { WorkflowListItem } from "../../types/WorkflowListItem";
import type { Project } from "../../types/Project";
import { noteLocalWorkflowRemoval } from "../../utils/localWorkflowRemovals";
import { projectInWorkspace } from "../../utils/projectInWorkspace";
import { projectPagePath } from "../../utils/projectPagePath";
import { projectDeleteFailureMessage } from "../../utils/projectDeletion";
import useNavigationStore from "../../stores/NavigationStore";
import { useScopeContext } from "../../hooks/useScopeContext";
import { focusMainColumn } from "../../hooks/useSidebarChrome";
import { useNavigationSelection } from "../../hooks/useNavigationControls";
import { useSidebarOrder } from "../../hooks/useSidebarOrder";
import { useSidebarRowActions } from "../../hooks/useSidebarRowActions";
import { useShowWorkflow } from "../../hooks/useShowWorkflow";
import { getLogger } from "../../utils/logger";
import type { SidebarProps } from "../../types";
import { SIDEBAR_LABEL_ID } from "../../constants/SidebarNav";

const sidebarLog = getLogger("Sidebar");

export function Sidebar({
  collapsed,
  onToggleCollapsed,
  onRevealSection,
  toggleLabel,
  peek,
}: SidebarProps) {
  const { navigationSelectedValue: selectedNav, setNavState } =
    useNavigationSelection();
  // fallow-ignore-next-line code-duplication -- the run of one `useState` per
  // independent piece of modal state here echoes the same run in
  // CollectionExportImport.tsx; both are the React idiom every stateful modal
  // shares by construction, and consolidating either into one reducer over
  // unrelated flags would add machinery, not remove behaviour
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<string | null>(
    null,
  );
  const [showCollectionManager, setShowCollectionManager] = useState(false);
  const [exportingWorkflowId, setExportingWorkflowId] = useState<string | null>(
    null,
  );
  const [exportingWorkflowName, setExportingWorkflowName] = useState<
    string | null
  >(null);
  const [expandedProjects, setExpandedProjects] = useState<Set<string>>(
    new Set(),
  );
  const [exportingCollectionId, setExportingCollectionId] = useState<
    string | null
  >(null);
  const [exportingCollectionName, setExportingCollectionName] = useState<
    string | null
  >(null);
  const [showNewWorkflowPrompt, setShowNewWorkflowPrompt] = useState(false);
  const [addWorkflowToProjectTarget, setAddWorkflowToProjectTarget] = useState<
    string | null
  >(null);
  const [deleteWorkflowTarget, setDeleteWorkflowTarget] = useState<{
    workflowId: string;
    name: string;
  } | null>(null);
  const [deleteProjectTarget, setDeleteProjectTarget] = useState<{
    projectId: string;
    name: string;
  } | null>(null);

  const workflows = useSidebarStore((s) => s.workflows);
  const allWorkflows = useSidebarStore((s) => s.allWorkflows);
  const projects = useSidebarStore((s) => s.projects);
  const environments = useEnvironmentStore((s) => s.environments);
  const isRefreshing = useSidebarStore((s) => s.isRefreshing);
  const workflowsFailed = useSidebarStore((s) => s.workflowsFailed);
  const projectsFailed = useSidebarStore((s) => s.projectsFailed);
  const searchQuery = useSidebarStore((s) => s.searchQuery);
  const closeTab = useTabStore((s) => s.closeTab);
  const workflowVersion = useSidebarStore((s) => s.workflowVersion);
  const projectVersion = useSidebarStore((s) => s.projectVersion);
  const refreshAll = useSidebarStore((s) => s.refreshAll);
  const setActiveWorkspaceId = useSidebarStore((s) => s.setActiveWorkspaceId);
  const navigate = useNavigate();
  const showWorkflow = useShowWorkflow();

  // Workspace context — scope sidebar data to the active workspace
  const { workspaceId, workspaceSlug, isReady: isScopeReady } = useScopeContext();

  // Sync workspace ID to the sidebar store so fetches are workspace-scoped
  useEffect(() => {
    setActiveWorkspaceId(isScopeReady ? workspaceId : null);
  }, [isScopeReady, setActiveWorkspaceId, workspaceId]);

  useEffect(() => {
    if (!isScopeReady || !workspaceId) return;
    void useEnvironmentStore.getState().fetchEnvironments(workspaceId);
  }, [isScopeReady, workspaceId]);

  // Refresh the CURRENT tab when a mutation signals a change. Routing through
  // refreshAll(nav) means the projects tab refetches projects + all workflows
  // (incl. project-attached), so newly added/assigned workflows show up. Read
  // the nav fresh so these don't re-run merely on tab switch.
  useEffect(() => {
    if (workflowVersion > 0) {
      void refreshAll(useNavigationStore.getState().selectedNavVal);
    }
  }, [workflowVersion, refreshAll]);

  useEffect(() => {
    if (projectVersion > 0) {
      void refreshAll(useNavigationStore.getState().selectedNavVal);
      // An imported project or Postman collection can bring an environment;
      // the lists above do not refetch it, so the pickers would miss it until
      // the next window focus or restart.
      const wsId = useSidebarStore.getState().activeWorkspaceId;
      if (wsId) void useEnvironmentStore.getState().fetchEnvironments(wsId);
    }
  }, [projectVersion, refreshAll]);

  // Auto-refresh when the user returns to the tab/window after it was hidden
  // or unfocused — data may have changed elsewhere while they were away.
  useEffect(() => {
    const refreshOnReturn = () => {
      if (document.visibilityState !== "visible") return;
      void refreshAll(useNavigationStore.getState().selectedNavVal);
      const wsId = useSidebarStore.getState().activeWorkspaceId;
      if (wsId) void useEnvironmentStore.getState().fetchEnvironments(wsId);
    };
    window.addEventListener("focus", refreshOnReturn);
    document.addEventListener("visibilitychange", refreshOnReturn);
    return () => {
      window.removeEventListener("focus", refreshOnReturn);
      document.removeEventListener("visibilitychange", refreshOnReturn);
    };
  }, [refreshAll]);


  const createNewWorkflow = () => {
    setShowNewWorkflowPrompt(true);
  };

  const handleCreateWorkflow = async (name: string) => {
    if (!isScopeReady || !workspaceId) {
      toast.error(
        "Workspace context is still loading. Please retry once a workspace is selected.",
      );
      return;
    }

    try {
      const workflow = await createBlankWorkflow(workspaceId, name);
      void refreshAll(selectedNav);
      showWorkflow(workflow);
    } catch (error) {
      sidebarLog.error("Error creating workflow:", error);
    }
  };

  const handleCreateWorkflowInProject = async (name: string) => {
    if (!isScopeReady || !workspaceId || !addWorkflowToProjectTarget) {
      toast.error("Workspace or project context is not ready.");
      return;
    }

    try {
      const workflow = await createBlankWorkflow(workspaceId, name, addWorkflowToProjectTarget);
      void refreshAll("projects");
      showWorkflow(workflow);
      toast.success(`Workflow "${name}" created and added to project`);
    } catch (error) {
      sidebarLog.error("Error creating workflow in project:", error);
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : "Failed to create workflow in project",
      );
    } finally {
      setAddWorkflowToProjectTarget(null);
    }
  };

  const handleAssignWorkflowToProject = async (
    projectId: string,
    workflowId: string,
  ) => {
    if (!isScopeReady || !workspaceId) {
      toast.error(
        "Workspace context is still loading. Please retry once a workspace is selected.",
      );
      return;
    }

    try {
      await apiweave.projects.addWorkflow(workspaceId, projectId, workflowId);
      toast.success("Workflow assigned to project");
      void refreshAll("projects");
    } catch (error) {
      sidebarLog.error("Error assigning workflow to project:", error);
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : "Failed to assign workflow to project",
      );
    }
  };

  const handleWorkflowClick = async (workflow: WorkflowListItem) => {
    if (!isScopeReady || !workspaceId) {
      toast.error("Select a workspace before opening workflows.");
      return;
    }

    setSelectedWorkflowId(workflow.workflowId);

    try {
      showWorkflow(await apiweave.workflows.get(workspaceId, workflow.workflowId));
    } catch (error) {
      toast.error("Unable to open workflow. Please retry.");
      sidebarLog.error("Error fetching full workflow payload:", error);
    }
  };

  const handleExportWorkflow = (workflow: WorkflowListItem) => {
    setExportingWorkflowId(workflow.workflowId);
    setExportingWorkflowName(workflow.name);
  };

  const handleExportProject = (project: Project) => {
    setExportingCollectionId(project.collectionId);
    setExportingCollectionName(project.name);
  };

  const handleCreateNew = () => {
    if (selectedNav === "workflows" || selectedNav === "home") {
      createNewWorkflow();
    } else if (selectedNav === "projects") {
      setShowCollectionManager(true);
    }
  };

  const handleDeleteWorkflow = async () => {
    if (!isScopeReady || !workspaceId) {
      toast.error("Select a workspace before deleting workflows.");
      setDeleteWorkflowTarget(null);
      return;
    }

    try {
      const workflowId = deleteWorkflowTarget?.workflowId;
      if (!workflowId) return;
      // Marked before the request: the deletion is broadcast after commit and
      // can reach the open canvas before this await resolves, which would toast
      // a second time and blame an agent for what the user just did.
      noteLocalWorkflowRemoval(workflowId);
      await apiweave.workflows.delete(workspaceId, workflowId);
      toast.success("Workflow deleted permanently");

      setSelectedWorkflowId((prev) => (prev === workflowId ? null : prev));
      closeTab(workflowId);
      await refreshAll(selectedNav);
    } catch (error) {
      sidebarLog.error("Error deleting workflow:", error);
      toast.error((error as Error).message || "Error deleting workflow");
    } finally {
      setDeleteWorkflowTarget(null);
    }
  };

  const handleDeleteProject = async () => {
    if (!isScopeReady || !workspaceId) {
      toast.error("Select a workspace before deleting projects.");
      setDeleteProjectTarget(null);
      return;
    }

    try {
      const projectId = deleteProjectTarget?.projectId;
      if (!projectId) return;
      await apiweave.projects.delete(workspaceId, projectId);
      toast.success("Project deleted permanently");

      setExpandedProjects((prev) => {
        const next = new Set(prev);
        next.delete(projectId);
        return next;
      });
      await refreshAll(selectedNav);
    } catch (error) {
      sidebarLog.error("Error deleting project:", error);
      toast.error(projectDeleteFailureMessage(error));
    } finally {
      setDeleteProjectTarget(null);
    }
  };

  const rowActions = useSidebarRowActions({
    workspaceId,
    isScopeReady,
    selectedNav,
    refreshAll,
    allWorkflows,
    onWorkflowLeft: (workflowId) =>
      setSelectedWorkflowId((prev) => (prev === workflowId ? null : prev)),
    onProjectLeft: (projectId) =>
      setExpandedProjects((prev) => {
        const next = new Set(prev);
        next.delete(projectId);
        return next;
      }),
  });

  const order = useSidebarOrder(isScopeReady ? workspaceId : null);

  const filteredWorkflows = useMemo(() => {
    if (!searchQuery) return workflows;
    const q = searchQuery.toLowerCase();
    return workflows.filter(
      (wf) =>
        wf.name?.toLowerCase().includes(q) ||
        wf.description?.toLowerCase().includes(q),
    );
  }, [workflows, searchQuery]);

  const filteredProjects = useMemo(() => {
    // Dropped during render, not in the effect that clears the store: a
    // workspace switch hands this component the new id and the previous
    // workspace's rows in the same commit, and the one row that must not
    // render from it is the one that would fire `agents:resolveLocalPath`
    // with the new workspace and the old workspace's project.
    const inWorkspace = projects.filter((p) =>
      projectInWorkspace(p, workspaceId),
    );
    if (!searchQuery) return inWorkspace;
    const q = searchQuery.toLowerCase();
    return inWorkspace.filter((p) => p.name?.toLowerCase().includes(q));
  }, [projects, searchQuery, workspaceId]);

  const toggleProject = (projectId: string) => {
    setExpandedProjects((prev) => {
      const next = new Set(prev);
      next.has(projectId) ? next.delete(projectId) : next.add(projectId);
      return next;
    });
  };

  // Railing while focus is inside the body (Ctrl+B from a row or the filter)
  // would leave focus on an element that just became inert, which the browser
  // drops to `<body>`. Move it to the main column before that happens. Closing
  // the overlay takes the same path, and `useSidebarChrome`'s effect then puts
  // focus back on the overlay's trigger — this runs first, being the child.
  const bodyRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!collapsed) return;
    const body = bodyRef.current;
    if (body !== null && body.contains(document.activeElement)) {
      focusMainColumn();
    }
  }, [collapsed]);

  return (
    <>
      <aside
        id={SIDEBAR_LABEL_ID}
        data-collapsed={collapsed}
        className="flex h-full w-full flex-col overflow-hidden bg-surface text-text-primary"
        aria-label="Sidebar"
      >
        <SidebarHead collapsed={collapsed} />

        {/* Resting the pointer here opens the rail. The footer is left out: its
            buttons change place when the sidebar opens, and would slip from
            under a pointer on its way to one. */}
        <div
          className="flex min-h-0 flex-1 flex-col"
          onPointerEnter={(event) => {
            if (event.pointerType !== "touch") peek?.onHoverStart();
          }}
          onPointerLeave={peek?.onHoverEnd}
          onPointerDown={peek?.onHoverEnd}
        >
          <SidebarNav
            collapsed={collapsed}
            onToggleCollapsed={onToggleCollapsed}
            onRevealSection={onRevealSection}
            {...(toggleLabel !== undefined && { toggleLabel })}
            peeking={peek?.open === true}
          />

          {/* The body below, with the workspace button, is inert in the rail. */}
          {collapsed && (
            <div className="flex shrink-0 justify-center px-2 pt-2">
              <WorkspaceRailButton />
            </div>
          )}

          {/* The section panel and its header are the expanded sidebar's body.
              The rail keeps the flex slot empty so the footer stays at the
              bottom; no list is squeezed into 68px.

              The body stays mounted while collapsed and is made invisible
              instead: unmounting it threw away every list's scroll position and
              each section's own state on every collapse/expand, and the overlay
              opens and closes the same way. `visibility: hidden` (unlike
              `display: none`) keeps the boxes laid out, so scroll offsets
              survive, and stops it painting; `inert` takes the subtree out of
              the tab order, the accessibility tree, pointer input and
              programmatic `focus()`. Focus inside it when it railed is moved out
              first (see `bodyRef`). The flex slot itself is unchanged, so the
              rail's layout is exactly as before. */}
          <div
            ref={bodyRef}
            className={[
              "flex min-h-0 flex-1 flex-col overflow-hidden",
              collapsed ? "invisible" : "",
            ]
              .filter(Boolean)
              .join(" ")}
            inert={collapsed}
          >
            <SidebarHeader
              selectedNav={selectedNav}
              onCreateNew={handleCreateNew}
              isRefreshing={isRefreshing}
            />

            <div className="flex-1 overflow-hidden">
              {/* One scroll region per panel: the workflow list is the only
                  element that scrolls, and it owns the stable gutter. No
                  second scroll container sits beside it on the sidebar's
                  right edge. */}
              {/* Home is a page in the main column; beside it the sidebar keeps
                  the workflow list, so the workspace stays one click away. */}
              <SidebarScrollPanel
                hidden={selectedNav !== "workflows" && selectedNav !== "home"}
                isRefreshing={isRefreshing}
              >
                <WorkflowList
                  workflows={filteredWorkflows}
                  selectedWorkflowId={selectedWorkflowId}
                  isRefreshing={isRefreshing}
                  searchQuery={searchQuery}
                  loadFailed={workflowsFailed && workflows.length === 0}
                  allInProjects={workflows.length === 0 && allWorkflows.length > 0}
                  onRetry={() => void refreshAll(selectedNav)}
                  onWorkflowClick={handleWorkflowClick}
                  onExportWorkflow={handleExportWorkflow}
                  onDeleteWorkflow={(workflowId: string, name: string) =>
                    setDeleteWorkflowTarget({ workflowId, name })
                  }
                  onRenameWorkflow={rowActions.open.renameWorkflow}
                  onDuplicateWorkflow={rowActions.duplicateWorkflow}
                  onMoveWorkflowToProject={rowActions.open.moveWorkflowToProject}
                  onMoveWorkflowToWorkspace={
                    rowActions.open.moveWorkflowToWorkspace
                  }
                  onCreateWorkflow={createNewWorkflow}
                  onReorderWorkflows={
                    searchQuery ? undefined : order.reorderWorkflows
                  }
                />
              </SidebarScrollPanel>
              <SidebarScrollPanel
                hidden={selectedNav !== "projects"}
                isRefreshing={isRefreshing}
                className="p-2 motion-reduce:transition-none"
              >
                <ProjectList
                  projects={filteredProjects}
                  workflows={allWorkflows}
                  environments={environments}
                  selectedWorkflowId={selectedWorkflowId}
                  isRefreshing={isRefreshing}
                  searchQuery={searchQuery}
                  loadFailed={workflowsFailed && allWorkflows.length === 0}
                  projectsFailed={projectsFailed}
                  onRetry={() => void refreshAll(selectedNav)}
                  expandedProjects={expandedProjects}
                  onToggleProject={toggleProject}
                  onOpenProject={(projectId) => {
                    if (!workspaceSlug) return;
                    navigate(projectPagePath(workspaceSlug, projectId));
                  }}
                  onWorkflowClick={handleWorkflowClick}
                  onExportWorkflow={handleExportWorkflow}
                  onDeleteWorkflow={(workflowId: string, name: string) =>
                    setDeleteWorkflowTarget({ workflowId, name })
                  }
                  onExportProject={handleExportProject}
                  onDeleteProject={(projectId: string, name: string) =>
                    setDeleteProjectTarget({ projectId, name })
                  }
                  onRenameProject={rowActions.open.renameProject}
                  onMoveProjectToWorkspace={
                    rowActions.open.moveProjectToWorkspace
                  }
                  onRenameWorkflow={rowActions.open.renameWorkflow}
                  onDuplicateWorkflow={rowActions.duplicateWorkflow}
                  onMoveWorkflowToProject={rowActions.open.moveWorkflowToProject}
                  onMoveWorkflowToWorkspace={
                    rowActions.open.moveWorkflowToWorkspace
                  }
                  onCreateProject={() => setShowCollectionManager(true)}
                  onAddWorkflowToProject={(projectId: string) => {
                    setAddWorkflowToProjectTarget(projectId);
                  }}
                  onAssignWorkflowToProject={handleAssignWorkflowToProject}
                  onReorderProjects={
                    searchQuery ? undefined : order.reorderProjects
                  }
                  onReorderProjectWorkflows={order.reorderProjectWorkflows}
                />
              </SidebarScrollPanel>
              {selectedNav === "agents" && <AgentsManager className="h-full" />}
              {selectedNav === "settings" && (
                <SettingsContent
                  onNavigate={(path: string) => navigate(path)}
                  onSwitchNav={(section) => setNavState(section)}
                />
              )}
            </div>
          </div>
        </div>

        <SidebarFooter collapsed={collapsed} />
      </aside>

      {showCollectionManager && (
        <CollectionManager
          open={true}
          onClose={() => setShowCollectionManager(false)}
        />
      )}

      {exportingWorkflowId && (
        <WorkflowExportImport
          workflowId={exportingWorkflowId}
          {...(exportingWorkflowName && {
            workflowName: exportingWorkflowName,
          })}
          initialTab="export"
          onClose={() => {
            setExportingWorkflowId(null);
            setExportingWorkflowName(null);
          }}
        />
      )}

      {exportingCollectionId && (
        <CollectionExportImport
          projectId={exportingCollectionId}
          {...(exportingCollectionName && {
            projectName: exportingCollectionName,
          })}
          isOpen={true}
          onClose={() => {
            setExportingCollectionId(null);
            setExportingCollectionName(null);
          }}
          mode="export"
        />
      )}

      <ConfirmDialog
        open={!!deleteWorkflowTarget}
        onClose={() => setDeleteWorkflowTarget(null)}
        onConfirm={handleDeleteWorkflow}
        title="Delete workflow permanently"
        message={
          <span>
            Permanently delete workflow{" "}
            <strong className="text-text-primary">
              &quot;{deleteWorkflowTarget?.name ?? "Untitled workflow"}&quot;
            </strong>
            ? This removes its graph and run history links from this workspace
            and cannot be undone.
          </span>
        }
        confirmLabel="Delete permanently"
        intent="error"
      />

      <ProjectDeleteDialog
        open={!!deleteProjectTarget}
        projectName={deleteProjectTarget?.name}
        onClose={() => setDeleteProjectTarget(null)}
        onConfirm={handleDeleteProject}
      />

      <PromptDialog
        open={showNewWorkflowPrompt}
        onClose={() => setShowNewWorkflowPrompt(false)}
        onSubmit={handleCreateWorkflow}
        title="New workflow"
        message="Enter a name for your workflow."
        placeholder="My workflow"
        submitLabel="Create"
      />

      <PromptDialog
        open={!!addWorkflowToProjectTarget}
        onClose={() => setAddWorkflowToProjectTarget(null)}
        onSubmit={handleCreateWorkflowInProject}
        title="New workflow in project"
        message="Enter a name for the new workflow. It will be automatically assigned to this project."
        placeholder="My workflow"
        submitLabel="Create & assign"
      />

      <SidebarRowDialogs
        actions={rowActions}
        workspaceId={workspaceId}
        projects={projects}
        environments={environments}
        allWorkflows={allWorkflows}
      />
    </>
  );
}
