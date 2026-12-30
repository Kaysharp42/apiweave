import type { z } from "zod"
import type { ImportReferenceSchema } from "../zod-schemas/ImportReferenceSchema"

export type ImportReference = z.infer<typeof ImportReferenceSchema>
