import type { z } from "zod"
import type { RunOperationPaceSchema } from "../zod-schemas/RunOperationPaceSchema"

export type RunOperationPace = z.infer<typeof RunOperationPaceSchema>
