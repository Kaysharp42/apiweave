import { z } from "zod"

/** One check as a run film shows it. Values are present only when they are safe and could be read back. */
export const RunFilmCheckSchema = z
  .object({
    /** `total equals 42.00`. */
    text: z.string().min(1),
    outcome: z.enum(["passed", "failed", "skipped"]),
    expected: z.string().optional(),
    received: z.string().optional(),
    /** Why a failed check did not pass, when no received value can be shown. */
    reason: z.string().optional(),
  })
  .strict()
