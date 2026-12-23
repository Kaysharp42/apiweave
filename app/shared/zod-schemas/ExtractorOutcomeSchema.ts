import { z } from "zod"
import { JsonValueTypeSchema } from "./JsonValueTypeSchema"

export const ExtractorOutcomeSchema = z
  .object({
    producerNodeId: z.string().min(1),
    variableName: z.string().min(1),
    path: z.string(),
    matched: z.boolean(),
    observedType: JsonValueTypeSchema.nullable(),
    failureReason: z.enum(["path-missing", "type-mismatch", "invalid-path"]).nullable().optional(),
    /** On a miss: whether the variable still holds a value from before. */
    keptEarlierValue: z.boolean().optional(),
  })
  .strict()
