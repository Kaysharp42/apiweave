import type { z } from "zod"
import type { RunStartedBySchema } from "../zod-schemas/RunStartedBySchema"

export type RunStartedBy = z.infer<typeof RunStartedBySchema>
