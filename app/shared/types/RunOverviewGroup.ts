import type { z } from "zod"
import type { RunOverviewGroupSchema } from "../zod-schemas/RunOverviewGroupSchema"

export type RunOverviewGroup = z.infer<typeof RunOverviewGroupSchema>
