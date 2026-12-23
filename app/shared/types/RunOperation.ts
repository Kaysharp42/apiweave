import type { z } from "zod"
import type { RunOperationSchema } from "../zod-schemas/RunOperationSchema"

export type RunOperation = z.infer<typeof RunOperationSchema>
