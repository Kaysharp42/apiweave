import type { z } from "zod"
import type { RunOverviewPaceSchema } from "../zod-schemas/RunOverviewPaceSchema"

export type RunOverviewPace = z.infer<typeof RunOverviewPaceSchema>
