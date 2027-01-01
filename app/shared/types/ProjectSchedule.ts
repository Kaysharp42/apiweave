import type { z } from "zod"
import type { ProjectScheduleSchema } from "../zod-schemas/ProjectScheduleSchema"

export type ProjectSchedule = z.infer<typeof ProjectScheduleSchema>
