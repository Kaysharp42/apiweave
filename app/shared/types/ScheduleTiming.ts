import type { z } from "zod"
import type { ScheduleTimingSchema } from "../zod-schemas/ProjectScheduleSchema"

export type ScheduleTiming = z.infer<typeof ScheduleTimingSchema>
