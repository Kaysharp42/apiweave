import { z } from "zod"
import { TimestampSchema } from "./TimestampSchema"

/** A workflow's pace in a run overview: how long it usually takes, and whether it is slow or failing now. */
export const RunOverviewPaceSchema = z
  .object({
    /** Median duration of passing runs in the last 7 days, same environment; null with fewer than 3 passes. */
    usualMs: z.number().nonnegative().nullable(),
    /** Median duration of the last 5 passing runs, same environment; null with no passing run. */
    recentMs: z.number().nonnegative().nullable(),
    /** recentMs is at least 1.3× usualMs and at least 50 ms slower. */
    slower: z.boolean(),
    /** Start of the current consecutive run of slow passes; null when not slower, or when the newest passing sample is not itself slow (slower can be true with this null). */
    slowerSince: TimestampSchema.nullable(),
    /** When the latest finished run failed: the first failure of that unbroken run; null otherwise. */
    failingSince: TimestampSchema.nullable(),
    /** Pass↔fail changes across the marks (finished runs only). */
    flips: z.number().int().nonnegative(),
    /** At least 3 pass↔fail changes in the marks. */
    flaky: z.boolean(),
  })
  .strict()
