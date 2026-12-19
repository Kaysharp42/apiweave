import { z } from "zod"

/**
 * Where a run sits in a data-driven run: iteration `index` (1-based) of
 * `count`, one run per data row, all sharing `groupId`. The row's values are
 * never stored with the run — only its position. A load run's iterations
 * also carry `load: true`.
 */
export const RunIterationSchema = z
  .object({
    groupId: z.string().min(1),
    index: z.number().int().positive(),
    count: z.number().int().positive(),
    /** Set on a load run's iterations, absent on a data-driven run's. A load run prunes history itself. */
    load: z.literal(true).optional(),
  })
  .strict()
