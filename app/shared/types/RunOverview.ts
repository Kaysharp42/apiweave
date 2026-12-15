import type { z } from "zod"
import type { RunOverviewSchema } from "../zod-schemas/RunOverviewSchema"

export type RunOverview = z.infer<typeof RunOverviewSchema>
