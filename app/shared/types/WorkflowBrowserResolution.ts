import type { WorkflowBrowserSettings } from "./WorkflowBrowserSettings"

export type WorkflowBrowserResolution =
  | { readonly kind: "settings"; readonly settings: WorkflowBrowserSettings }
  | { readonly kind: "refused"; readonly code: "browser_settings_unsupported" | "browser_settings_conflict"; readonly message: string }
