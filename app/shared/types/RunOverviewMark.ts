import type { z } from "zod"
import type { RunOverviewMarkSchema } from "../zod-schemas/RunOverviewMarkSchema"

export type RunOverviewMark = z.infer<typeof RunOverviewMarkSchema>
