import type { WorkflowBrowserSettings } from "@shared/types/WorkflowBrowserSettings";

/** What adopting a recording's browser settings did to the workflow's stored values. */
export interface BrowserAdoption {
  /** The settings the workflow stores after adoption: recorded values fill only missing fields. */
  readonly stored: WorkflowBrowserSettings;
  /** True when the recorded values added a field the workflow did not have. */
  readonly added: boolean;
}
