export interface PostmanImportTargetProps {
  /** True to create a new project, false to import into an existing one. */
  readonly createNew: boolean;
  readonly onCreateNewChange: (createNew: boolean) => void;
  readonly projectName: string;
  readonly onProjectNameChange: (name: string) => void;
  readonly targetProjectId: string;
  readonly onTargetProjectIdChange: (projectId: string) => void;
}
