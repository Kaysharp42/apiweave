import type { AppInfo } from "@shared/types/AppInfo";

/** The one description of APIWeave, shared by the About dialog and Settings. */
export interface AboutContentProps {
  readonly info: AppInfo | null;
  readonly loadError: string | null;
  readonly copied: "diagnostics" | "path" | null;
  readonly onCopy: (text: string, kind: "diagnostics" | "path") => void;
  /**
   * Show the logo and name above the details. The dialog needs it (it has no
   * title of its own); Settings › About's card already carries "APIWeave", so
   * it hides this header and the name is not printed twice.
   */
  readonly showHeader?: boolean;
}
