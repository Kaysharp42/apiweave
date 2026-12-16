import type { z } from "zod"
import type { RunOperationsSchema } from "../zod-schemas/RunOperationsSchema"

export type RunOperations = z.infer<typeof RunOperationsSchema>
