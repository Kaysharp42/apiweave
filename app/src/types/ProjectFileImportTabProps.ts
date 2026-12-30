import type { ReactNode } from "react";
import type { ProjectFileImportKind } from "./ProjectFileImportKind";
import type { ProjectImportTargetSelectProps } from "./ProjectImportTargetSelectProps";

export interface ProjectFileImportTabProps {
  kind: ProjectFileImportKind;
  /** The project to import into, and the choices. */
  projectSelect: Omit<ProjectImportTargetSelectProps, "id">;
  sanitize: boolean;
  onSanitizeChange: (sanitize: boolean) => void;
  hasFile: boolean;
  isLoading: boolean;
  onFileSelect: (file: File) => void;
  onImport: () => void;
  /** What the file asks of the person's own values, shown before the button. */
  question?: ReactNode;
}
