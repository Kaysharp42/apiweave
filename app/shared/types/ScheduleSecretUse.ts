import type { z } from "zod"
import type { ScheduleSecretUseSchema } from "../zod-schemas/ProjectScheduleSchema"

export type ScheduleSecretUse = z.infer<typeof ScheduleSecretUseSchema>
