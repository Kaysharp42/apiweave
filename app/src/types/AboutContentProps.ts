import type { AppInfo } from "@shared/types/AppInfo";

/** The one description of APIWeave, shared by the About dialog and Settings. */
export interface AboutContentProps {
  readonly info: AppInfo | null;
  readonly loadError: string | null;
  readonly copied: "diagnostics" | "path" | null;
  readonly onCopy: (text: string, kind: "diagnostics" | "path") => void;
}
