import type { z } from "zod"
import type { ExtractorMissModeSchema } from "../zod-schemas/ExtractorMissModeSchema"

export type ExtractorMissMode = z.infer<typeof ExtractorMissModeSchema>
