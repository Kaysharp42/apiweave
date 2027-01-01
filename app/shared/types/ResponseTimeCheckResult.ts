import type { z } from "zod"
import type { ResponseTimeCheckResultSchema } from "../zod-schemas/ResponseTimeCheckResultSchema"

export type ResponseTimeCheckResult = z.infer<typeof ResponseTimeCheckResultSchema>
