import type { z } from "zod"
import type { FailureKindSchema } from "../zod-schemas/FailureKindSchema"

export type FailureKind = z.infer<typeof FailureKindSchema>
