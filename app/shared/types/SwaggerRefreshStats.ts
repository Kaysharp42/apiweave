import type { z } from "zod"
import type { SwaggerRefreshStatsSchema } from "../zod-schemas/SwaggerRefreshStatsSchema"

export type SwaggerRefreshStats = z.infer<typeof SwaggerRefreshStatsSchema>
