import { useState } from "react";
import { useWorkflow } from "../contexts/WorkflowContext";
import { toast } from "sonner";
import ButtonSelect from "./ButtonSelect";
import { Spinner } from "./atoms/Spinner";
import { Card } from "./molecules/Card";
import { EmptyState } from "./molecules/EmptyState";
import { SettingRow } from "./molecules/SettingRow";
import { apiweave } from "../utils/apiweaveClient";
import { useScopeContext } from "../hooks/useScopeContext";
import type { SelectOption } from "../types";

/** The value of the "No project" option: the workflow belongs to none. */
const NO_PROJECT = "";

/**
 * The right panel's Settings tab: which project this workflow belongs to.
 *
 * The tab is one block because the panel is 320px wide. Assignment goes
 * through the same IPC calls the canvas has always used and the context's
 * collection id keeps the title, the canvas and the sidebar in step; the
 * workflow itself is not saved from here, so autosave is unaffected.
 */
export function WorkflowSettingsPanel() {
  const {
    workflowId,
    collections,
    isLoadingCollections,
    refreshCollectionsAndWorkflows,
    currentCollection,
    currentCollectionId,
    setCurrentCollectionId,
  } = useWorkflow();
  const [assignmentLoading, setAssignmentLoading] = useState(false);
  const { workspaceId } = useScopeContext();

  const handleAssignToProject = async (projectId: string): Promise<void> => {
    if (!workflowId) {
      toast.error("Workflow ID not found");
      return;
    }
    if (!workspaceId) {
      toast.error("Workspace scope is not ready");
      return;
    }

    const selectedProject = collections.find(
      (project) => project.collectionId === projectId,
    );
    if (!selectedProject) {
      toast.error("Project not found");
      return;
    }

    setAssignmentLoading(true);
    try {
      await apiweave.projects.addWorkflow(workspaceId, projectId, workflowId);
      setCurrentCollectionId(selectedProject.collectionId);
      toast.success(`Workflow added to "${selectedProject.name}"`);
      refreshCollectionsAndWorkflows?.();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      toast.error(`Failed to add workflow to project: ${message}`);
    } finally {
      setAssignmentLoading(false);
    }
  };

  const handleRemoveFromProject = async (): Promise<void> => {
    if (!workflowId || !currentCollection) {
      toast.error("No project assignment to remove");
      return;
    }
    if (!workspaceId) {
      toast.error("Workspace scope is not ready");
      return;
    }

    setAssignmentLoading(true);
    try {
      await apiweave.projects.removeWorkflow(
        workspaceId,
        currentCollection.collectionId,
        workflowId,
      );
      setCurrentCollectionId(null);
      toast.success(`Workflow removed from "${currentCollection.name}"`);
      refreshCollectionsAndWorkflows?.();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      toast.error(`Failed to remove workflow from project: ${message}`);
    } finally {
      setAssignmentLoading(false);
    }
  };

  const handleProjectChange = (value: string): void => {
    if (assignmentLoading) return;

    if (value === NO_PROJECT) {
      // Choosing "No project" while already unassigned — or while the stored id
      // names a project this workspace no longer lists — is a no-op, not a
      // failed removal: there is no project here to remove the workflow from.
      if (currentCollection !== null) void handleRemoveFromProject();
      return;
    }

    void handleAssignToProject(value);
  };

  const projectOptions: SelectOption[] = [
    { value: NO_PROJECT, label: "No project" },
    ...collections.map((project) => ({
      value: project.collectionId,
      label: project.name,
    })),
  ];

  // A stored collection id that is not among this workspace's projects (the
  // project was deleted, or the list has not caught up) is not a choice in the
  // menu: without this the trigger fell through to the generic "Select"
  // placeholder, which reads like "nothing to show" rather than "no project".
  const selectedProjectId =
    currentCollection !== null ? (currentCollectionId ?? NO_PROJECT) : NO_PROJECT;

  const firstLoad = isLoadingCollections && collections.length === 0;

  return (
    <div className="h-full w-full overflow-y-auto p-3">
      <Card flush>
        {firstLoad ? (
          <div
            className="flex items-center gap-2 px-4 py-3 text-body text-text-secondary"
            aria-busy="true"
          >
            <Spinner size="sm" />
            Loading projects…
          </div>
        ) : collections.length === 0 ? (
          <EmptyState
            title="No projects available"
            description="Create a project to organize workflows"
            className="py-6"
          />
        ) : (
          <SettingRow
            block
            title="Project"
            control={
              <ButtonSelect
                label="Project"
                // The list may grow to 320px, wider than this panel's body;
                // left wide it scrolls the body sideways and the card slides
                // out of view. Hold it to the trigger's width instead.
                containerClass="[&_[role=listbox]]:max-w-full"
                options={projectOptions}
                value={selectedProjectId}
                loading={assignmentLoading}
                onChange={handleProjectChange}
              />
            }
          />
        )}
      </Card>
    </div>
  );
}

export default WorkflowSettingsPanel;
