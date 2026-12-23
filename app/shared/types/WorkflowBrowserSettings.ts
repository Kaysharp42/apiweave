import type { z } from "zod"
import type { WorkflowBrowserSettingsSchema } from "../zod-schemas/WorkflowBrowserSettingsSchema"

export type WorkflowBrowserSettings = z.infer<typeof WorkflowBrowserSettingsSchema>
