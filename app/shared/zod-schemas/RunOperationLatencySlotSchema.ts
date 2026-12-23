import { z } from "zod"
import { TimestampSchema } from "./TimestampSchema"

/** Median passing latency of one operation in one 3-hour UTC slot within the last 7 days. */
export const RunOperationLatencySlotSchema = z
  .object({
    /** Start of the 3-hour UTC slot. */
    at: TimestampSchema,
    medianMs: z.number().nonnegative(),
    /** Passing samples in this slot. */
    count: z.number().int().positive(),
  })
  .strict()
