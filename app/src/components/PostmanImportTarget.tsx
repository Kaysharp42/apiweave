import { Input } from "./atoms/Input";
import { ProjectOptions } from "./atoms/ProjectOptions";
import { Select } from "./atoms/Select";
import { Segmented } from "./molecules/Segmented";
import useSidebarStore from "../stores/SidebarStore";
import type { PostmanImportTargetProps } from "../types";

/** Chooses between creating a new project (named here) and importing into an existing one. */
export function PostmanImportTarget(props: PostmanImportTargetProps) {
  const { createNew, onCreateNewChange, projectName, onProjectNameChange } = props;
  const { targetProjectId, onTargetProjectIdChange } = props;
  const projects = useSidebarStore((s) => s.projects);

  return (
    <div className="space-y-2">
      <Segmented
        ariaLabel="Import target"
        value={createNew ? "new" : "existing"}
        onChange={(value) => onCreateNewChange(value === "new")}
        options={[
          { value: "new", label: "Create new project" },
          { value: "existing", label: "Import to existing project" },
        ]}
      />
      {createNew ? (
        <Input
          label="Project name"
          value={projectName}
          placeholder="Defaults to the collection name"
          onChange={(event) => onProjectNameChange(event.target.value)}
        />
      ) : (
        <Select
          value={targetProjectId}
          onChange={(event) => onTargetProjectIdChange(event.target.value)}
          aria-label="Target project"
        >
          <option value="">Select project…</option>
          <ProjectOptions projects={projects} />
        </Select>
      )}
    </div>
  );
}
