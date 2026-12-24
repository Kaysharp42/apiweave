import { withoutCanvasOnlyNodes } from "@shared/graph/frames";
import { initialWorkflowGraph } from "@shared/graph/initial_workflow_graph";
import {
  useState,
  useEffect,
  useCallback,
  useMemo,
  type ChangeEvent,
  type DragEvent,
} from "react";
import { toast } from "sonner";
import {
  Trash2,
  Plus,
  X,
  GripVertical,
  Eye,
  EyeOff,
  ArrowLeft,
  Pencil,
  ListOrdered,
} from "lucide-react";
import { Modal } from "./molecules/Modal";
import { Select } from "./atoms/Select";
import { ProjectDeleteDialog } from "./molecules/ProjectDeleteDialog";
import { EmptyState } from "./molecules/EmptyState";
import { Notice } from "./molecules/Notice";
import { PromptDialog } from "./molecules/PromptDialog";
import { Button } from "./atoms/Button";
import { IconButton } from "./atoms/IconButton";
import { AgentLaunchButton } from "./organisms/AgentLaunchButton";
import { Input } from "./atoms/Input";
import { TextArea } from "./atoms/TextArea";
import useSidebarStore from "../stores/SidebarStore";
import {
  DefaultCollectionColor,
  PresetCollectionColors,
} from "../constants/CollectionColors";
import { useScopeContext } from "../hooks/useScopeContext";
import { projectInWorkspace } from "../utils/projectInWorkspace";
import { projectDeleteFailureMessage } from "../utils/projectDeletion";
import { useUnappliedChanges } from "../hooks/useUnappliedChanges";
import { assertUnchanged, sameValue } from "../utils/assertUnchanged";
import { recordChanged } from "../utils/recordFields";
import type { Project } from "../types/Project";
import type { Workflow } from "../types/Workflow";
import { apiweave } from "../utils/apiweaveClient";
import { moveWorkflowToProject } from "../utils/moveWorkflowToProject";
import { getLogger } from "../utils/logger";

const collectionLog = getLogger("CollectionManager");

interface ExtendedProject extends Project {
  color?: string;
  workflowOrder?: Array<{
    workflowId: string;
    order: number;
    enabled: boolean;
    continueOnFail: boolean;
  }>;
  workflowCount: number;
}

interface WorkflowOrderItem {
  workflowId: string;
  order: number;
  enabled: boolean;
  continueOnFail: boolean;
  workflow: Workflow | undefined;
}

interface ProjectFormData {
  name: string;
  description: string;
  color: string;
}

interface ProjectManagerState {
  projects: ExtendedProject[];
  workflows: Workflow[];
  selectedProject: ExtendedProject | null;
  isEditing: boolean;
  isManagingWorkflows: boolean;
  workflowOrder: WorkflowOrderItem[];
  draggedIndex: number | null;
  formData: ProjectFormData;
  error: string;
  deleteTarget: string | null;
}

const createInitialState = (): ProjectManagerState => ({
  projects: [],
  workflows: [],
  selectedProject: null,
  isEditing: false,
  isManagingWorkflows: false,
  workflowOrder: [],
  draggedIndex: null,
  formData: { name: "", description: "", color: DefaultCollectionColor },
  error: "",
  deleteTarget: null,
});

/** What the form edits of a project; a new one's blanks. */
const projectFields = (project: ExtendedProject | null) => ({
  name: project?.name ?? "",
  description: project?.description ?? "",
  color: project?.color || DefaultCollectionColor,
});

interface ProjectManagerProps {
  open: boolean;
  onClose: () => void;
}

export function CollectionManager({ open, onClose }: ProjectManagerProps) {
  const [state, setState] = useState<ProjectManagerState>(() =>
    createInitialState(),
  );
  const [showCreateWorkflowPrompt, setShowCreateWorkflowPrompt] =
    useState(false);
  const { workspaceId, isReady } = useScopeContext();

  const {
    workflows,
    selectedProject,
    isEditing,
    isManagingWorkflows,
    workflowOrder,
    draggedIndex,
    formData,
    error,
    deleteTarget,
  } = state;

  const getProjectId = useCallback(
    (project: ExtendedProject): string =>
      project.collectionId,
    [],
  );

  /**
   * The rows rendered are filtered to the current workspace during render:
   * `state.projects` is refetched in an effect after the workspace changes, so
   * until that lands the state still holds the previous workspace's rows —
   * and a row from it is what fires `agents:resolveLocalPath` with the new
   * workspace and the old workspace's project ("project not found" on every
   * switch). Same fix as `useWorkspaceTabs` applies to the open tabs.
   */
  const visibleProjects = useMemo(
    () => state.projects.filter((p) => projectInWorkspace(p, workspaceId)),
    [state.projects, workspaceId],
  );

  const fetchWorkflows = useCallback(async (): Promise<Workflow[]> => {
    if (!isReady || !workspaceId) {
      return [];
    }
    try {
      const data = await apiweave.workflows.list(workspaceId, true);
      return [...data.items];
    } catch (err: unknown) {
      collectionLog.error("Error fetching workflows:", err);
    }
    return [];
  }, [isReady, workspaceId]);

  const fetchProjects = useCallback(async (): Promise<ExtendedProject[]> => {
    if (!isReady || !workspaceId) {
      return [];
    }
    try {
      const data = await apiweave.projects.list(workspaceId);
      return data.items as ExtendedProject[];
    } catch (err: unknown) {
      collectionLog.error("Error fetching projects:", err);
    }
    return [];
  }, [isReady, workspaceId]);

  useEffect(() => {
    if (!isReady || !workspaceId) return;
    (async () => {
      const [nextProjects, nextWorkflows] = await Promise.all([
        fetchProjects(),
        fetchWorkflows(),
      ]);
      setState((prev) => ({
        ...prev,
        projects: nextProjects,
        workflows: nextWorkflows,
      }));
    })();
  }, [fetchProjects, fetchWorkflows, isReady, workspaceId]);

  const resetEditingState = useCallback(() => {
    setState((prev) => ({
      ...prev,
      isEditing: false,
      selectedProject: null,
      error: "",
    }));
  }, []);

  useUnappliedChanges(
    workspaceId,
    () => isEditing && !sameValue(formData, projectFields(selectedProject)),
    {
      name: () => selectedProject?.name ?? "a new project",
      changed: async () =>
        selectedProject && workspaceId
          ? recordChanged(projectFields(selectedProject), async () => {
              const { items } = await apiweave.projects.list(workspaceId);
              const current = (items as ExtendedProject[]).find(
                (p) => getProjectId(p) === getProjectId(selectedProject),
              );
              return current && projectFields(current);
            })
          : false,
      discard: resetEditingState,
    },
  );

  const updateFormData = useCallback((patch: Partial<ProjectFormData>) => {
    setState((prev) => ({
      ...prev,
      formData: { ...prev.formData, ...patch },
    }));
  }, []);

  const handleCreate = () => {
    setState((prev) => ({
      ...prev,
      isEditing: true,
      selectedProject: null,
      formData: { name: "", description: "", color: DefaultCollectionColor },
      error: "",
    }));
  };

  const handleEdit = (project: ExtendedProject) => {
    setState((prev) => ({
      ...prev,
      isEditing: true,
      selectedProject: project,
      formData: {
        name: project.name,
        description: project.description || "",
        color: project.color || DefaultCollectionColor,
      },
      error: "",
    }));
  };

  const handleSave = async () => {
    if (!formData.name.trim()) {
      setState((prev) => ({ ...prev, error: "Project name is required" }));
      return;
    }
    if (!workspaceId) {
      setState((prev) => ({ ...prev, error: "Workspace scope is not ready" }));
      return;
    }
    try {
      if (selectedProject) {
        const latest = await fetchProjects();
        // The list too, so that reopening shows the project as it is now.
        setState((prev) => ({ ...prev, projects: latest }));
        const current = latest.find(
          (p) => getProjectId(p) === getProjectId(selectedProject),
        );
        assertUnchanged(
          "project",
          projectFields(selectedProject),
          current && projectFields(current),
        );
        await apiweave.projects.update(
          workspaceId,
          getProjectId(selectedProject),
          formData,
        );
      } else {
        await apiweave.projects.create({ workspaceId, ...formData });
      }
      toast.success(selectedProject ? "Project updated" : "Project created");
      const nextProjects = await fetchProjects();
      setState((prev) => ({
        ...prev,
        projects: nextProjects,
        isEditing: false,
        selectedProject: null,
        error: "",
      }));
      useSidebarStore.getState().signalProjectsRefresh();
    } catch (err: unknown) {
      collectionLog.error("Error saving project:", err);
      setState((prev) => ({
        ...prev,
        error: err instanceof Error && err.message ? err.message : "Error saving project",
      }));
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    if (!workspaceId) {
      toast.error("Workspace scope is not ready");
      return;
    }
    try {
      await apiweave.projects.delete(workspaceId, deleteTarget);
      toast.success("Project deleted");
      const nextProjects = await fetchProjects();
      if (selectedProject && getProjectId(selectedProject) === deleteTarget) {
        setState((prev) => ({
          ...prev,
          selectedProject: null,
          isEditing: false,
        }));
      }
      setState((prev) => ({ ...prev, projects: nextProjects }));
      useSidebarStore.getState().signalProjectsRefresh();
    } catch (err: unknown) {
      collectionLog.error("Error deleting project:", err);
      toast.error(projectDeleteFailureMessage(err));
    } finally {
      setState((prev) => ({ ...prev, deleteTarget: null }));
    }
  };

  const handleCancel = () => {
    resetEditingState();
  };

  const handleManageWorkflows = (project: ExtendedProject) => {
    const projectId = getProjectId(project);
    setState((prev) => ({
      ...prev,
      selectedProject: project,
      isManagingWorkflows: true,
    }));
    const projectWorkflows = workflows.filter(
      (w) => w.collectionId === projectId,
    );
    if (project.workflowOrder && project.workflowOrder.length > 0) {
      const sorted = project.workflowOrder.toSorted(
        (a: { order?: number }, b: { order?: number }) =>
          (a.order ?? 0) - (b.order ?? 0),
      );
      const orderedWorkflows: WorkflowOrderItem[] = sorted
        .map(
          (wo: {
            workflowId: string;
            order?: number;
            enabled?: boolean;
            continueOnFail?: boolean;
          }) => ({
            workflowId: wo.workflowId,
            order: wo.order ?? 0,
            enabled: wo.enabled ?? true,
            continueOnFail: wo.continueOnFail ?? true,
            workflow: projectWorkflows.find(
              (w) => w.workflowId === wo.workflowId,
            ),
          }),
        )
        .filter((wo: WorkflowOrderItem) => wo.workflow !== undefined);
      setState((prev) => ({ ...prev, workflowOrder: orderedWorkflows }));
    } else {
      setState((prev) => ({
        ...prev,
        workflowOrder: projectWorkflows.map((workflow, index) => ({
          workflowId: workflow.workflowId,
          order: index,
          enabled: true,
          continueOnFail: true,
          workflow,
        })),
      }));
    }
  };

  const handleBackFromWorkflows = async () => {
    // Picking under "Add more workflows" writes membership at once, so a
    // Back before Save order still changed projects' workflow counts.
    const nextProjects = await fetchProjects();
    setState((prev) => ({
      ...prev,
      projects: nextProjects,
      isManagingWorkflows: false,
      selectedProject: null,
      workflowOrder: [],
    }));
  };

  const handleSaveWorkflowOrder = async () => {
    if (!selectedProject || !workspaceId) return;
    try {
      const orderData = workflowOrder.map((wo, index) => ({
        workflowId: wo.workflowId,
        order: index,
        enabled: wo.enabled,
        continueOnFail: wo.continueOnFail,
      }));
      await apiweave.projects.update(
        workspaceId,
        getProjectId(selectedProject),
        { workflowOrder: orderData },
      );
      toast.success("Workflow order saved");
      const nextProjects = await fetchProjects();
      setState((prev) => ({
        ...prev,
        projects: nextProjects,
        isManagingWorkflows: false,
        selectedProject: null,
        workflowOrder: [],
      }));
      useSidebarStore.getState().signalProjectsRefresh();
    } catch (err: unknown) {
      collectionLog.error("Error saving workflow order:", err);
      toast.error(err instanceof Error && err.message ? err.message : "Error saving workflow order");
    }
  };

  const handleDragStart = (index: number) =>
    setState((prev) => ({ ...prev, draggedIndex: index }));
  const handleDragOver = (e: DragEvent<HTMLDivElement>, index: number) => {
    e.preventDefault();
    if (draggedIndex === null || draggedIndex === index) return;
    const newOrder = [...workflowOrder];
    const draggedItem = newOrder[draggedIndex]!;
    newOrder.splice(draggedIndex, 1);
    newOrder.splice(index, 0, draggedItem);
    setState((prev) => ({
      ...prev,
      workflowOrder: newOrder,
      draggedIndex: index,
    }));
  };
  const handleDragEnd = () =>
    setState((prev) => ({ ...prev, draggedIndex: null }));

  const toggleWorkflowEnabled = (i: number) => {
    const n = [...workflowOrder];
    const item = n[i]!;
    n[i] = {
      workflowId: item.workflowId,
      order: item.order,
      enabled: !item.enabled,
      continueOnFail: item.continueOnFail,
      workflow: item.workflow,
    };
    setState((prev) => ({ ...prev, workflowOrder: n }));
  };

  const toggleWorkflowContinueOnFail = (i: number) => {
    const n = [...workflowOrder];
    const item = n[i]!;
    n[i] = {
      workflowId: item.workflowId,
      order: item.order,
      enabled: item.enabled,
      continueOnFail: !item.continueOnFail,
      workflow: item.workflow,
    };
    setState((prev) => ({ ...prev, workflowOrder: n }));
  };

  /**
   * Remove is an unassign, not an edit to the pending order: the workflow stops
   * being a member now, through the same path the sidebar's Move to project →
   * No project uses, so a project run can no longer pick it up. Only a
   * successful write drops the row, so a failure leaves the dialog as it was,
   * and the unassigned workflow becomes offerable under "Add more workflows".
   */
  const removeWorkflowFromOrder = async (i: number) => {
    const item = workflowOrder[i];
    if (!item) return;
    if (!workspaceId) {
      toast.error("Workspace scope is not ready");
      return;
    }
    try {
      const updated = await moveWorkflowToProject(
        workspaceId,
        item.workflowId,
        null,
      );
      setState((prev) => ({
        ...prev,
        workflows: prev.workflows.map((workflow) =>
          workflow.workflowId === updated.workflowId ? updated : workflow,
        ),
        workflowOrder: prev.workflowOrder.filter(
          (wo) => wo.workflowId !== item.workflowId,
        ),
      }));
      // The sidebar caches memberships and per-project counts; its projects
      // version refreshes both, which is the signal this dialog already sends
      // after saving the order.
      useSidebarStore.getState().signalProjectsRefresh();
    } catch (err: unknown) {
      collectionLog.error("Error removing workflow from project:", err);
      toast.error(
        err instanceof Error && err.message
          ? err.message
          : "Failed to remove workflow from project",
      );
    }
  };

  const addWorkflowToOrder = (workflow: Workflow) => {
    setState((prev) =>
      prev.workflowOrder.some((item) => item.workflowId === workflow.workflowId)
        ? prev
        : {
            ...prev,
            workflowOrder: [
              ...prev.workflowOrder,
              {
                workflowId: workflow.workflowId,
                order: prev.workflowOrder.length,
                enabled: true,
                continueOnFail: true,
                workflow,
              },
            ],
          },
    );
  };

  /**
   * An order row is not membership: `planProjectRun` reads its members from
   * `workflows.listByCollection`, so a workflow that only reached
   * `workflowOrder` would show in this dialog and never run. Picking one here
   * therefore goes through the same `projects.addWorkflow` the sidebar's
   * Assign control uses — which reassigns a workflow that belongs to another
   * project rather than refusing it — and only then joins the order.
   */
  const assignExistingWorkflow = async (workflowId: string): Promise<void> => {
    const workflow = workflows.find((w) => w.workflowId === workflowId);
    if (!workflow || !workspaceId || !selectedProject) return;
    try {
      const assigned = await apiweave.projects.addWorkflow(
        workspaceId,
        getProjectId(selectedProject),
        workflowId,
      );
      setState((prev) => ({
        ...prev,
        workflows: prev.workflows.map((w) =>
          w.workflowId === assigned.workflowId ? assigned : w,
        ),
      }));
      addWorkflowToOrder(assigned);
      useSidebarStore.getState().signalWorkflowsRefresh();
      useSidebarStore.getState().signalProjectsRefresh();
    } catch (err: unknown) {
      collectionLog.error("Error assigning workflow to project:", err);
      toast.error(
        err instanceof Error && err.message
          ? err.message
          : "Failed to assign workflow to project",
      );
    }
  };

  const handleSelectChange = (e: ChangeEvent<HTMLSelectElement>) => {
    const value = e.target.value;
    if (value === "__new__") {
      setShowCreateWorkflowPrompt(true);
      e.target.value = "";
      return;
    }
    if (value) {
      e.target.value = "";
      void assignExistingWorkflow(value);
    }
  };

  const handleCreateNewWorkflowInProject = async (
    name: string,
  ): Promise<void> => {
    if (!workspaceId || !selectedProject) return;
    const projectId = getProjectId(selectedProject);
    try {
      const workflow = await apiweave.workflows.create({
        workspaceId,
        collectionId: projectId,
        name,
        description: "",
        ...initialWorkflowGraph(),
        variables: {},
      });
      addWorkflowToOrder(workflow);
      useSidebarStore.getState().signalWorkflowsRefresh();
      toast.success(`Workflow "${name}" created and added to project`);
    } catch (err: unknown) {
      toast.error(err instanceof Error && err.message ? err.message : "Failed to create workflow in project");
    } finally {
      setShowCreateWorkflowPrompt(false);
    }
  };

  const availableWorkflows = workflows.filter(
    (w) =>
      w.collectionId !==
        (selectedProject ? getProjectId(selectedProject) : undefined) &&
      !workflowOrder.some((wo) => wo.workflowId === w.workflowId),
  );

  const modalTitle = isManagingWorkflows
    ? `Manage workflows: ${selectedProject?.name}`
    : isEditing
      ? selectedProject
        ? "Edit project"
        : "Create project"
      : "Projects";

  return (
    <>
      <Modal isOpen={open} onClose={onClose} title={modalTitle} size="lg">
        <div className="p-5 overflow-auto" style={{ maxHeight: "70vh" }}>
          {isManagingWorkflows ? (
            <div className="space-y-4">
              <Button
                variant="ghost"
                size="sm"
                onClick={handleBackFromWorkflows}
                className="flex items-center gap-1 text-text-secondary hover:text-text-primary"
              >
                <ArrowLeft className="w-4 h-4" /> Back to projects
              </Button>

              <div>
                <h3 className="text-body font-semibold text-text-secondary mb-2">
                  Execution order (drag to reorder)
                </h3>
                {workflowOrder.length === 0 ? (
                  <div className="text-center py-8 text-text-secondary text-body">
                    No workflows in this project yet
                  </div>
                ) : (
                  <div className="space-y-2">
                    {workflowOrder.map((wo, index) => (
                      <div
                        key={wo.workflowId}
                        draggable
                        onDragStart={() => handleDragStart(index)}
                        onDragOver={(e) => handleDragOver(e, index)}
                        onDragEnd={handleDragEnd}
                        className={`flex items-center gap-2 p-3 border rounded-(--aw-radius-md) transition-all ${
                          draggedIndex === index
                            ? "border-primary bg-surface-hover opacity-50"
                            : "border-border bg-surface-raised"
                        } ${!wo.enabled ? "opacity-60" : ""}`}
                      >
                        <div className="cursor-grab active:cursor-grabbing text-text-muted">
                          <GripVertical className="w-5 h-5" />
                        </div>
                        <div className="shrink-0 w-8 h-8 rounded-full bg-well text-text-secondary flex items-center justify-center font-semibold text-body">
                          {index + 1}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="font-medium text-text-primary truncate">
                            {wo.workflow?.name || wo.workflowId}
                          </div>
                          <div className="text-xs text-text-secondary">
                            {withoutCanvasOnlyNodes(wo.workflow?.nodes ?? []).length} nodes
                          </div>
                        </div>
                        <IconButton
                          variant="ghost"
                          size="xs"
                          onClick={() => toggleWorkflowEnabled(index)}
                          className={
                            wo.enabled
                              ? "text-status-success hover:bg-status-success/10"
                              : "text-text-muted hover:bg-surface-hover"
                          }
                          tooltip={wo.enabled ? "Enabled" : "Disabled"}
                        >
                          {wo.enabled ? (
                            <Eye className="w-4 h-4" />
                          ) : (
                            <EyeOff className="w-4 h-4" />
                          )}
                        </IconButton>
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => toggleWorkflowContinueOnFail(index)}
                          className={
                            wo.continueOnFail
                              ? "text-text-secondary"
                              : "text-status-error"
                          }
                          title={
                            wo.continueOnFail
                              ? "If this workflow fails, the project run goes on to the next one"
                              : "If this workflow fails, the project run stops here"
                          }
                        >
                          {wo.continueOnFail ? "Continue" : "Stop"}
                        </Button>
                        <IconButton
                          variant="ghost"
                          size="xs"
                          onClick={() => void removeWorkflowFromOrder(index)}
                          className="text-status-error hover:bg-status-error/10"
                          tooltip="Remove"
                        >
                          <X className="w-4 h-4" />
                        </IconButton>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {(availableWorkflows.length > 0 || selectedProject) && (
                <div>
                  <h3 className="text-body font-semibold text-text-secondary mb-2">
                    Add more workflows
                  </h3>
                  <Select
                    onChange={handleSelectChange}
                  >
                    <option value="">Select a workflow to add…</option>
                    <option value="__new__">New workflow…</option>
                    {availableWorkflows.map((w) => (
                      <option key={w.workflowId} value={w.workflowId}>
                        {w.name}
                      </option>
                    ))}
                  </Select>
                </div>
              )}

              <div className="flex gap-2 justify-end pt-4 border-t border-border">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleBackFromWorkflows}
                >
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={handleSaveWorkflowOrder}
                >
                  Save order
                </Button>
              </div>
            </div>
          ) : isEditing ? (
            <div className="space-y-4">
              {error && <Notice tone="error">{error}</Notice>}
              <div>
                <label
                  htmlFor="project-name"
                  className="block text-body font-medium text-text-secondary mb-1"
                >
                  Project name *
                </label>
                <Input
                  id="project-name"
                  type="text"
                  value={formData.name}
                  onChange={(e) => updateFormData({ name: e.target.value })}
                  size="sm"
                  placeholder="e.g., Staging tests"
                />
              </div>
              <div>
                <label
                  htmlFor="project-description"
                  className="block text-body font-medium text-text-secondary mb-1"
                >
                  Description
                </label>
                <TextArea
                  id="project-description"
                  value={formData.description}
                  onChange={(e) =>
                    updateFormData({ description: e.target.value })
                  }
                  size="sm"
                  className="w-full resize-none"
                  placeholder="Optional description…"
                  rows={3}
                />
              </div>
              <div>
                <div className="block text-body font-medium text-text-secondary mb-2">
                  Project color
                </div>
                <div className="flex gap-2 flex-wrap">
                  {PresetCollectionColors.map((color) => (
                    <button
                      type="button"
                      key={color}
                      onClick={() => updateFormData({ color })}
                      className={`w-8 h-8 rounded-full border-2 transition-all p-0 ${formData.color === color ? "border-text-primary scale-110" : "border-border"}`}
                      style={{ backgroundColor: color }}
                      title={color}
                      aria-label={`Select color ${color}`}
                    />
                  ))}
                </div>
              </div>
              <div className="flex gap-2 justify-end pt-4">
                <Button variant="ghost" size="sm" onClick={handleCancel}>
                  Cancel
                </Button>
                <Button variant="primary" size="sm" onClick={handleSave}>
                  {selectedProject ? "Update" : "Create"}
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              {visibleProjects.length === 0 ? (
                <EmptyState
                  title="No projects yet"
                  description="Create one to organize your workflows."
                />
              ) : (
                visibleProjects.map((project) => (
                  <div
                    key={getProjectId(project)}
                    className="p-3 rounded-(--aw-radius-lg) bg-surface-raised shadow-lit hover:bg-surface-hover transition-colors"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 flex-1 min-w-0">
                        {project.color && (
                          <div
                            className="w-4 h-4 rounded-full shrink-0"
                            style={{ backgroundColor: project.color }}
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="font-medium text-text-primary truncate">
                            {project.name}
                          </div>
                          {project.description && (
                            <div className="text-xs text-text-secondary truncate">
                              {project.description}
                            </div>
                          )}
                          <div className="text-xs text-text-secondary mt-1">
                            {project.workflowCount} workflow
                            {project.workflowCount !== 1 ? "s" : ""}
                          </div>
                        </div>
                      </div>
                      <div className="flex gap-1.5 shrink-0">
                        {/*
                          The project's local folder is the one most users will
                          ever set — a workflow-level path only matters inside a
                          monorepo. `collectionId` rather than `getProjectId`:
                          the path table keys on the DB primary key.
                        */}
                        <AgentLaunchButton
                          scopeKind="project"
                          scopeId={project.collectionId}
                        />
                        <IconButton
                          size="xs"
                          onClick={() => handleManageWorkflows(project)}
                          tooltip="Manage workflow order"
                        >
                          <ListOrdered className="w-3.5 h-3.5" />
                        </IconButton>
                        <IconButton
                          size="xs"
                          onClick={() => handleEdit(project)}
                          tooltip="Edit project"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </IconButton>
                        <IconButton
                          variant="ghost"
                          size="xs"
                          onClick={() =>
                            setState((prev) => ({
                              ...prev,
                              deleteTarget: getProjectId(project),
                            }))
                          }
                          className="text-status-error hover:bg-status-error/10"
                          tooltip="Delete"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </IconButton>
                      </div>
                    </div>
                  </div>
                ))
              )}

              <div className="pt-4 border-t border-border">
                <Button variant="primary" size="sm" onClick={handleCreate}>
                  <Plus className="w-4 h-4 mr-1" /> New project
                </Button>
              </div>
            </div>
          )}
        </div>
      </Modal>

      <ProjectDeleteDialog
        open={!!deleteTarget}
        onClose={() => setState((prev) => ({ ...prev, deleteTarget: null }))}
        onConfirm={handleDeleteConfirm}
      />

      <PromptDialog
        open={showCreateWorkflowPrompt}
        onClose={() => setShowCreateWorkflowPrompt(false)}
        onSubmit={handleCreateNewWorkflowInProject}
        title="New workflow in project"
        message="Enter a name for the new workflow. It will be created and added to this project."
        placeholder="My workflow"
        submitLabel="Create & add"
      />
    </>
  );
}

export default CollectionManager;
