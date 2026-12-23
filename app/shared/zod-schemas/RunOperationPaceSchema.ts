import { z } from "zod"
import { TimestampSchema } from "./TimestampSchema"

/** An API operation's pace: the workflow pace rule applied to its passing node timings, same environment. */
export const RunOperationPaceSchema = z
  .object({
    /** Median passing duration in the last 7 days, same environment; null with fewer than 3 passing samples. */
    usualMs: z.number().nonnegative().nullable(),
    /** Median of the last 5 passing samples, same environment; null with no passing sample. */
    recentMs: z.number().nonnegative().nullable(),
    /** recentMs is at least 1.3× usualMs and at least 50 ms slower. */
    slower: z.boolean(),
    /** Start of the current consecutive run of slow passes; null when not slower or the newest sample is not slow. */
    slowerSince: TimestampSchema.nullable(),
  })
  .strict()
