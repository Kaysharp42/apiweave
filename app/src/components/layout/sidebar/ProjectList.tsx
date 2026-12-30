import { FolderKanban } from "lucide-react";
import { ProjectItem } from "./ProjectItem";
import { SidebarListEmptyState } from "./SidebarListEmptyState";
import { SidebarLoadFailed } from "./SidebarLoadFailed";
import { useRowReorder } from "../../../hooks/useRowReorder";
import type { ProjectListProps } from "../../../types";

/**
 * Renders the project list section of the sidebar.
 * Shows empty state or list of expandable project items.
 */
export function ProjectList({
  projects,
  searchQuery,
  expandedProjects,
  onToggleProject,
  onCreateProject,
  onReorderProjects,
  projectsFailed,
  onRetry,
  ...itemProps
}: ProjectListProps) {
  const { listProps, rowReorder } = useRowReorder(
    projects.map((project) => project.collectionId),
    onReorderProjects,
  );

  if (projects.length === 0 && projectsFailed) {
    return <SidebarLoadFailed icon={FolderKanban} items="Projects" onRetry={onRetry} />;
  }

  // fallow-ignore-next-line code-duplication -- the empty-state-or-rows shape WorkflowList shares is the whole of a sidebar list; the empty state itself is shared as SidebarListEmptyState, and the rows differ.
  if (projects.length === 0) {
    return (
      <SidebarListEmptyState
        icon={FolderKanban}
        items="projects"
        emptyDescription="Create projects to organize your workflows"
        createLabel="Create project"
        searchQuery={searchQuery}
        onCreate={onCreateProject}
      />
    );
  }

  return (
    <ul
      className="w-full list-none space-y-1 px-0.5 font-sans"
      {...listProps}
    >
      {projects.map((project) => (
        <ProjectItem
          key={project.collectionId}
          project={project}
          isExpanded={expandedProjects.has(project.collectionId)}
          reorder={rowReorder(project.collectionId)}
          onToggle={onToggleProject}
          {...itemProps}
        />
      ))}
    </ul>
  );
}
