import { initialWorkflowGraph } from "@shared/graph/initial_workflow_graph";
import { useState, useEffect, useCallback } from "react";
import { useParams, useNavigate } from "react-router";
import { FolderKanban, ArrowLeft, FileText, Plus } from "lucide-react";
import { Button } from "../components/atoms/Button";
import { Card } from "../components/molecules/Card";
import { Badge } from "../components/atoms/Badge";
import { Spinner } from "../components/atoms/Spinner";
import { EmptyState } from "../components/molecules/EmptyState";
import { PromptDialog } from "../components/molecules/PromptDialog";
import { ProjectRunPanel } from "../components/organisms/ProjectRunPanel";
import useCanvasStore from "../stores/CanvasStore";
import { useWorkspace } from "../contexts/WorkspaceContext";
import { dragStyle, noDragStyle } from "../utils/windowDragStyles";
import { apiweave } from "../utils/apiweaveClient";
import useAgentWriteRefresh from "../hooks/useAgentWriteRefresh";
import { toast } from "sonner";
import type { Project } from "../types/Project";
import type { Workflow } from "../types/Workflow";

interface ProjectWithWorkflows {
  project: Project;
  workflows: Workflow[];
}

/**
 * WorkspaceProjectPage — displays a project's workflows within a workspace.
 * Route: /:orgSlug/:workspaceSlug/projects/:projectId
 */
export function WorkspaceProjectPage() {
  const { orgSlug, workspaceSlug, projectId } = useParams<{
    orgSlug: string;
    workspaceSlug: string;
    projectId: string;
  }>();
  const navigate = useNavigate();
  const {
    currentWorkspace,
    currentOrg,
    isLoading: isWorkspaceLoading,
  } = useWorkspace();

  const [data, setData] = useState<ProjectWithWorkflows | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCreatePrompt, setShowCreatePrompt] = useState(false);
  const [allWorkflows, setAllWorkflows] = useState<Workflow[]>([]);
  const [showAssignDropdown, setShowAssignDropdown] = useState(false);

  const orgSlugValue = currentOrg?.slug ?? orgSlug ?? "personal";
  const wsSlugValue = currentWorkspace?.slug ?? workspaceSlug ?? "";

  const loadData = useCallback(async () => {
    if (!currentWorkspace?.workspaceId || !projectId) return;
    setIsLoading(true);
    setError(null);
    try {
      const [projectRes, projectWorkflows, allWorkflowsRes] =
        await Promise.all([
          apiweave.projects.get(currentWorkspace.workspaceId, projectId),
          apiweave.projects.listWorkflows(
            currentWorkspace.workspaceId,
            projectId,
          ),
          apiweave.workflows.list(currentWorkspace.workspaceId),
        ]);
      setData({ project: projectRes, workflows: [...projectWorkflows] });
      setAllWorkflows([...allWorkflowsRes.items]);
    } catch {
      setError(
        "Failed to load project. You may not have access to this workspace.",
      );
    } finally {
      setIsLoading(false);
    }
  }, [currentWorkspace, projectId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // The project and its workflow lists are local state; an agent moving a
  // workflow in or out over MCP has to re-run this load.
  useAgentWriteRefresh(["projects", "workflows"], loadData);

  // The loading and not-found states still need the main column's drag surface:
  // the loaded state's breadcrumb row is it, and none of these early returns
  // may leave the window without a place to grab.
  const backRow = (to: string) => (
    <div
      style={dragStyle}
      className="aw-top-row aw-drag-row-6 flex items-center gap-2 py-4 pl-6 border-b border-border dark:border-border-dark bg-surface dark:bg-surface-dark"
    >
      <Button
        variant="ghost"
        size="sm"
        onClick={() => navigate(to)}
        icon={<ArrowLeft className="w-4 h-4" />}
        style={noDragStyle}
      >
        Back
      </Button>
    </div>
  );

  // 404 / unauthorized: workspace not found or not accessible
  if (!isWorkspaceLoading && !currentWorkspace) {
    return (
      <div className="flex flex-col h-full overflow-auto">
        {backRow("/")}
        <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8">
          <FolderKanban
            className="w-16 h-16 text-text-muted dark:text-text-muted-dark"
            strokeWidth={1.5}
          />
          <h2 className="text-heading font-semibold text-text-primary dark:text-text-primary-dark">
            Workspace not found
          </h2>
          <p className="text-body text-text-secondary dark:text-text-secondary-dark text-center max-w-md">
            The workspace &quot;{workspaceSlug}&quot; does not exist.
          </p>
          <Button
            variant="primary"
            intent="default"
            size="sm"
            onClick={() => navigate("/")}
          >
            Go to Home
          </Button>
        </div>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="flex flex-col h-full overflow-auto">
        {backRow(`/${orgSlugValue}/${wsSlugValue}/workflows`)}
        <div className="flex flex-1 items-center justify-center">
          <Spinner size="md" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="flex flex-col h-full overflow-auto">
        {backRow(`/${orgSlugValue}/${wsSlugValue}/workflows`)}
        <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8">
          <FolderKanban
            className="w-16 h-16 text-text-muted dark:text-text-muted-dark"
            strokeWidth={1.5}
          />
          <h2 className="text-heading font-semibold text-text-primary dark:text-text-primary-dark">
            Project not found
          </h2>
          <p className="text-body text-text-secondary dark:text-text-secondary-dark text-center max-w-md">
            {error ??
              "The project you are looking for does not exist or has been removed."}
          </p>
          <Button
            variant="primary"
            intent="default"
            size="sm"
            onClick={() =>
              navigate(`/${orgSlugValue}/${wsSlugValue}/workflows`)
            }
          >
            Back to Workflows
          </Button>
        </div>
      </div>
    );
  }

  const { project, workflows } = data;
  const wsId = currentWorkspace?.workspaceId ?? "";
  const unassignedWorkflows = allWorkflows.filter(
    (wf) => !wf.collectionId || wf.collectionId !== projectId,
  );

  const handleCreateWorkflowInProject = async (name: string): Promise<void> => {
    if (!wsId || !projectId) return;
    try {
      const workflow = await apiweave.workflows.create({
        workspaceId: wsId,
        collectionId: projectId,
        name,
        description: "",
        ...initialWorkflowGraph(),
        variables: {},
      });
      toast.success(`Workflow "${name}" created and added to project`);
      navigate(
        `/${orgSlugValue}/${wsSlugValue}/workflows/${workflow.workflowId}`,
      );
    } catch (err: unknown) {
      toast.error(
        err instanceof Error && err.message
          ? err.message
          : "Failed to create workflow in project",
      );
    } finally {
      setShowCreatePrompt(false);
    }
  };

  const handleAssignWorkflow = async (workflowId: string): Promise<void> => {
    if (!wsId || !projectId) return;
    try {
      await apiweave.projects.addWorkflow(wsId, projectId, workflowId);
      toast.success("Workflow assigned to project");
      void loadData();
    } catch (err: unknown) {
      toast.error(
        err instanceof Error && err.message
          ? err.message
          : "Failed to assign workflow to project",
      );
    } finally {
      setShowAssignDropdown(false);
    }
  };

  return (
    <div className="flex flex-col h-full overflow-auto">
      {/* Breadcrumb */}
      <div
        style={dragStyle}
        className="aw-top-row aw-drag-row-6 flex items-center gap-2 py-4 pl-6 border-b border-border dark:border-border-dark bg-surface dark:bg-surface-dark"
      >
        <Button
          variant="ghost"
          size="sm"
          onClick={() => navigate(`/${orgSlugValue}/${wsSlugValue}/workflows`)}
          icon={<ArrowLeft className="w-4 h-4" />}
          style={noDragStyle}
        >
          Back
        </Button>
        <span className="text-text-muted dark:text-text-muted-dark">/</span>
        <span className="text-body text-text-secondary dark:text-text-secondary-dark">
          {currentOrg?.name ?? "Personal"}
        </span>
        <span className="text-text-muted dark:text-text-muted-dark">/</span>
        <span className="text-body text-text-secondary dark:text-text-secondary-dark">
          {currentWorkspace?.name ?? workspaceSlug}
        </span>
        <span className="text-text-muted dark:text-text-muted-dark">/</span>
        <span className="text-body font-medium text-text-primary dark:text-text-primary-dark">
          {project.name}
        </span>
      </div>

      {/* Project header */}
      <div className="px-6 py-8 border-b border-border dark:border-border-dark">
        <div className="flex items-center gap-3">
          <div
            className="w-10 h-10 rounded-sm flex items-center justify-center border border-border dark:border-border-dark"
            style={{
              backgroundColor: project.color
                ? `${project.color}20`
                : "var(--aw-primary)" + "20",
            }}
          >
            <FolderKanban
              className="w-5 h-5"
              style={{ color: project.color ?? "var(--aw-primary)" }}
            />
          </div>
          <div>
            <h1 className="text-title font-display font-bold tracking-tight text-text-primary dark:text-text-primary-dark">
              {project.name}
            </h1>
            {project.description && (
              <p className="text-body text-text-secondary dark:text-text-secondary-dark mt-0.5">
                {project.description}
              </p>
            )}
          </div>
          <Badge variant="ghost" size="sm" className="ml-auto">
            {workflows.length} workflow{workflows.length !== 1 ? "s" : ""}
          </Badge>
        </div>
      </div>

      {workflows.length > 0 && projectId && (
        <div className="px-6 pt-6">
          <ProjectRunPanel
            workspaceId={wsId}
            projectId={projectId}
            onOpenRun={(workflowId, runId) => {
              // The workflow's canvas mounts on navigation and opens History on this run.
              useCanvasStore.getState().openWorkflowHistory(workflowId, runId);
              navigate(
                `/${orgSlugValue}/${wsSlugValue}/workflows/${workflowId}`,
              );
            }}
          />
        </div>
      )}

      {/* Workflow list */}
      <div className="px-6 py-6">
        {workflows.length === 0 ? (
          <Card className="p-8">
            <EmptyState
              icon={
                <FileText
                  className="w-12 h-12 text-text-muted dark:text-text-muted-dark"
                  strokeWidth={1.5}
                />
              }
              title="No workflows in this project"
              description="Create a workflow and assign it to this project to see it here."
              action={
                <div className="flex flex-col gap-2 items-center">
                  <Button
                    variant="primary"
                    intent="success"
                    size="sm"
                    icon={<Plus className="w-4 h-4" />}
                    onClick={() => setShowCreatePrompt(true)}
                  >
                    Create Workflow in Project
                  </Button>
                  {unassignedWorkflows.length > 0 && (
                    <div className="relative">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() =>
                          setShowAssignDropdown(!showAssignDropdown)
                        }
                      >
                        Assign Existing Workflow
                      </Button>
                      {showAssignDropdown && (
                        <div className="absolute top-full left-0 right-0 mt-1 rounded-sm border border-border dark:border-border-dark bg-surface-raised dark:bg-surface-dark-raised max-h-60 overflow-y-auto z-10">
                          {unassignedWorkflows.map((wf) => (
                            <button
                              key={wf.workflowId}
                              type="button"
                              className="flex w-full items-center gap-2 px-3 py-2 text-left text-body hover:bg-surface-overlay dark:hover:bg-surface-dark-overlay transition-colors"
                              onClick={() =>
                                void handleAssignWorkflow(wf.workflowId)
                              }
                            >
                              <FileText className="w-4 h-4 shrink-0 text-text-muted dark:text-text-muted-dark" />
                              <span className="truncate text-text-primary dark:text-text-primary-dark">
                                {wf.name}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              }
            />
          </Card>
        ) : (
          <div className="space-y-2">
            {workflows.map((workflow) => (
              <div
                key={workflow.workflowId}
                onClick={() =>
                  navigate(
                    `/${orgSlugValue}/${wsSlugValue}/workflows/${workflow.workflowId}`,
                  )
                }
                className="cursor-pointer"
              >
                <Card className="p-4 hover:border-primary dark:hover:border-primary-light transition-colors duration-200 motion-reduce:transition-none rounded-sm">
                  <div className="flex items-center gap-3">
                    <FileText className="w-5 h-5 text-text-muted dark:text-text-muted-dark shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-text-primary dark:text-text-primary-dark truncate">
                        {workflow.name}
                      </div>
                      {workflow.description && (
                        <div className="text-xs text-text-secondary dark:text-text-secondary-dark truncate mt-0.5">
                          {workflow.description}
                        </div>
                      )}
                    </div>
                    <span className="text-xs text-text-muted dark:text-text-muted-dark">
                      {workflow.nodes?.length ?? 0} nodes
                    </span>
                  </div>
                </Card>
              </div>
            ))}
          </div>
        )}
      </div>

      <PromptDialog
        open={showCreatePrompt}
        onClose={() => setShowCreatePrompt(false)}
        onSubmit={handleCreateWorkflowInProject}
        title="New Workflow in Project"
        message="Enter a name for the new workflow. It will be automatically assigned to this project."
        placeholder="My Workflow"
        submitLabel="Create & Assign"
      />
    </div>
  );
}

export default WorkspaceProjectPage;
