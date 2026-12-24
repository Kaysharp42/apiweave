import type { z } from "zod"
import type { McpLayoutReportSchema } from "../zod-schemas/McpLayoutReportSchema"

export type McpLayoutReport = z.infer<typeof McpLayoutReportSchema>
