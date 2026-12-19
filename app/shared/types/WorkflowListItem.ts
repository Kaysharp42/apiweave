import type { z } from "zod"
import type { WorkflowListItemSchema } from "../zod-schemas/WorkflowListItemSchema"

export type WorkflowListItem = z.infer<typeof WorkflowListItemSchema>
