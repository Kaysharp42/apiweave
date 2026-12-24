import type { WorkflowBrowserSettings } from "@shared/types/WorkflowBrowserSettings";

export interface BrowserInputResult {
  readonly settings?: WorkflowBrowserSettings;
  readonly languageError?: string;
  readonly timeZoneError?: string;
}
