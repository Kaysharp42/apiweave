import type { WorkflowBrowserSettings } from "./WorkflowBrowserSettings"

/** A workflow's name and the browser settings it stores, as a resolution names it. */
export interface BrowserSettingsSource {
  readonly name: string
  readonly browser?: WorkflowBrowserSettings | undefined
}
