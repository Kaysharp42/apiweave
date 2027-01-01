import { withoutCanvasOnlyNodes } from "@shared/graph/frames";
import { initialWorkflowGraph } from "@shared/graph/initial_workflow_graph";
import { useState, useEffect, useCallback } from "react";
import { useParams, useNavigate } from "react-router";
import { FolderKanban, ArrowLeft, FileText, Play, Plus } from "lucide-react";
import { Button } from "../components/atoms/Button";
import ButtonSelect from "../components/ButtonSelect";
import { Card } from "../components/molecules/Card";
import { Spinner } from "../components/atoms/Spinner";
import { ActionMenu } from "../components/molecules/ActionMenu";
import { EmptyState } from "../components/molecules/EmptyState";
import { ListRow } from "../components/molecules/ListRow";
import { PromptDialog } from "../components/molecules/PromptDialog";
import { RowList } from "../components/molecules/RowList";
import { ProjectRunCards } from "../components/organisms/ProjectRunCards";
import { ProjectScheduleCard } from "../components/organisms/ProjectScheduleCard";
import { RunFilmDialog } from "../components/organisms/RunFilmDialog";
import { PageColumn } from "../components/layout/PageColumn";
import { PageTitle } from "../components/layout/PageTitle";
import { useWorkspace } from "../contexts/WorkspaceContext";
import { useOpenWorkflowRun } from "../hooks/useOpenWorkflowRun";
import { NO_ENVIRONMENT, useProjectRun } from "../hooks/useProjectRun";
import { noDragStyle } from "../utils/windowDragStyles";
import { apiweave } from "../utils/apiweaveClient";
import useAgentWriteRefresh from "../hooks/useAgentWriteRefresh";
import useEnvironmentStore from "../stores/EnvironmentStore";
import { useShowWorkflow } from "../hooks/useShowWorkflow";
import { toast } from "sonner";
import useCanvasStore from "../stores/CanvasStore";
import type { Project } from "../types/Project";
import type { Workflow } from "../types/Workflow";
import type { WorkflowListItem } from "../types/WorkflowListItem";

interface ProjectWithWorkflows {
  project: Project;
  workflows: Workflow[];
}

/** `color-mix` in a style value: the project colour is user data. */
function projectTint(color: string | undefined): string {
  return `color-mix(in srgb, ${color ?? "var(--aw-primary)"} 14%, transparent)`;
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
  const showWorkflow = useShowWorkflow();
  const {
    currentWorkspace,
    currentOrg,
    isLoading: isWorkspaceLoading,
  } = useWorkspace();

  const [data, setData] = useState<ProjectWithWorkflows | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCreatePrompt, setShowCreatePrompt] = useState(false);
  const [allWorkflows, setAllWorkflows] = useState<WorkflowListItem[]>([]);

  const orgSlugValue = currentOrg?.slug ?? orgSlug ?? "personal";
  const wsSlugValue = currentWorkspace?.slug ?? workspaceSlug ?? "";
  const wsId = currentWorkspace?.workspaceId ?? "";

  const projectRun = useProjectRun(wsId, projectId ?? "");
  const environmentsLoaded = useEnvironmentStore(
    (state) => state.loadedWorkspaceId === wsId,
  );
  const openWorkflow = useOpenWorkflowRun(wsId);
  const [watchedRunId, setWatchedRunId] = useState<string | null>(null);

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
          apiweave.workflows.listItems(currentWorkspace.workspaceId),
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

  // Every state of the page keeps the main column's drag row: `PageColumn`
  // supplies it, and the Back control opts out of dragging. None of these
  // early returns may leave the window without a place to grab.
  const backButton = (to: string) => (
    <Button
      variant="ghost"
      size="sm"
      onClick={() => navigate(to)}
      icon={<ArrowLeft className="w-4 h-4" />}
      style={noDragStyle}
    >
      Back
    </Button>
  );

  // 404 / unauthorized: workspace not found or not accessible
  if (!isWorkspaceLoading && !currentWorkspace) {
    return (
      <PageColumn head={backButton("/")} fill>
        <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8">
          <FolderKanban
            className="h-16 w-16 text-text-muted"
            strokeWidth={1.5}
          />
          <h2 className="text-heading font-semibold text-text-primary">
            Workspace not found
          </h2>
          <p className="text-body text-text-secondary text-center max-w-md">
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
      </PageColumn>
    );
  }

  if (isLoading) {
    return (
      <PageColumn
        head={backButton(`/${orgSlugValue}/${wsSlugValue}/workflows`)}
        fill
      >
        <div className="flex flex-1 items-center justify-center">
          <Spinner size="md" />
        </div>
      </PageColumn>
    );
  }

  if (error || !data) {
    return (
      <PageColumn
        head={backButton(`/${orgSlugValue}/${wsSlugValue}/workflows`)}
        fill
      >
        <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8">
          <FolderKanban
            className="h-16 w-16 text-text-muted"
            strokeWidth={1.5}
          />
          <h2 className="text-heading font-semibold text-text-primary">
            Project not found
          </h2>
          <p className="text-body text-text-secondary text-center max-w-md">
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
            Back to workflows
          </Button>
        </div>
      </PageColumn>
    );
  }

  const { project, workflows } = data;
  const unassignedWorkflows = allWorkflows.filter(
    (workflow) => !workflow.collectionId || workflow.collectionId !== projectId,
  );

  const environmentOptions = [
    { value: NO_ENVIRONMENT, label: "No environment" },
    ...projectRun.environments.map((environment) => ({
      value: environment.environmentId,
      label: environment.name,
    })),
  ];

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
      showWorkflow(workflow);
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
    }
  };

  const assignMenu = (
    <ActionMenu
      label="Assign existing…"
      text="Assign existing…"
      variant="ghost"
      items={unassignedWorkflows.map((workflow) => ({
        label: workflow.name,
        icon: FileText,
        onSelect: () => void handleAssignWorkflow(workflow.workflowId),
      }))}
    />
  );

  return (
    <PageColumn
      head={
        <>
          <Button
            variant="ghost"
            size="sm"
            onClick={() =>
              navigate(`/${orgSlugValue}/${wsSlugValue}/workflows`)
            }
            icon={<ArrowLeft className="w-4 h-4" />}
            style={noDragStyle}
          >
            Back
          </Button>
          <span className="text-text-muted">›</span>
          <span className="text-xs text-text-secondary">Projects</span>
          <span className="text-text-muted">›</span>
          <span className="truncate text-xs font-medium text-text-primary">
            {project.name}
          </span>
        </>
      }
    >
      <PageTitle
        icon={
          <div
            className="flex h-10 w-10 items-center justify-center rounded-(--aw-radius-md)"
            style={{ backgroundColor: projectTint(project.color) }}
          >
            <FolderKanban
              className="h-5 w-5"
              style={{ color: project.color ?? "var(--aw-primary)" }}
            />
          </div>
        }
        title={project.name}
        subtitle={project.description ?? undefined}
        meta={`${workflows.length} workflow${workflows.length !== 1 ? "s" : ""}`}
        actions={
          <div className="flex items-center gap-2">
            <ButtonSelect
              options={environmentOptions}
              value={projectRun.environmentId}
              onChange={projectRun.setEnvironmentId}
              label="Environment"
              containerClass="w-56"
            />
            <Button
              variant="primary"
              icon={<Play className="h-4 w-4" />}
              loading={projectRun.isStarting}
              disabled={
                projectRun.isStarting ||
                projectRun.isRunning ||
                workflows.length === 0
              }
              onClick={() => void projectRun.startRun()}
            >
              Run project
            </Button>
          </div>
        }
      />

      <div className="space-y-4">
        <ProjectRunCards
          run={projectRun}
          onOpenRun={(workflowId, runId) => void openWorkflow(workflowId, runId)}
          onWatch={setWatchedRunId}
        />
        <RunFilmDialog
          source={watchedRunId === null ? null : { kind: "project", id: watchedRunId }}
          onClose={() => setWatchedRunId(null)}
          onShowStep={(workflowId, runId, nodeId) => {
            setWatchedRunId(null);
            void openWorkflow(workflowId, runId).then((opened) => {
              if (opened) useCanvasStore.getState().focusNode(workflowId, nodeId);
            });
          }}
        />
        <ProjectScheduleCard
          workspaceId={wsId}
          projectId={projectId ?? ""}
          projectName={project.name}
          environments={projectRun.environments}
          environmentsLoaded={environmentsLoaded}
          defaultEnvironmentId={projectRun.environmentId === NO_ENVIRONMENT ? null : projectRun.environmentId}
          backgroundHref={`/${orgSlugValue}/${wsSlugValue}/settings/background`}
        />

        <Card
          title="Workflows"
          flush
          // The empty state carries the same two actions; never both at once.
          headerActions={
            workflows.length > 0 && (
              <>
                <Button
                  variant="secondary"
                  icon={<Plus className="h-4 w-4" />}
                  onClick={() => setShowCreatePrompt(true)}
                >
                  New workflow…
                </Button>
                {unassignedWorkflows.length > 0 && assignMenu}
              </>
            )
          }
        >
          {workflows.length === 0 ? (
            <EmptyState
              className="py-6"
              icon={
                <FileText className="h-8 w-8 text-text-muted" strokeWidth={1.5} />
              }
              title="No workflows in this project"
              description="Create a workflow and assign it to this project to see it here."
              action={
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <Button
                    variant="primary"
                    icon={<Plus className="h-4 w-4" />}
                    onClick={() => setShowCreatePrompt(true)}
                  >
                    Create workflow
                  </Button>
                  {unassignedWorkflows.length > 0 && assignMenu}
                </div>
              }
            />
          ) : (
            <RowList ariaLabel="Workflows in this project">
              {workflows.map((workflow) => (
                <ListRow
                  key={workflow.workflowId}
                  onSelect={() => void openWorkflow(workflow.workflowId)}
                  leading={<FileText className="h-4 w-4 text-text-secondary" />}
                  title={workflow.name}
                  meta={workflow.description ?? undefined}
                  trailing={`${withoutCanvasOnlyNodes(workflow.nodes ?? []).length} nodes`}
                />
              ))}
            </RowList>
          )}
        </Card>
      </div>

      <PromptDialog
        open={showCreatePrompt}
        onClose={() => setShowCreatePrompt(false)}
        onSubmit={handleCreateWorkflowInProject}
        title={`New workflow in ${project.name}`}
        message="Enter a name for the new workflow. It will be automatically assigned to this project."
        placeholder="My workflow"
        submitLabel="Create"
      />
    </PageColumn>
  );
}

export default WorkspaceProjectPage;
