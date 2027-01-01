import type { z } from "zod"
import type { ProjectScheduleSaveSchema } from "../zod-schemas/ProjectScheduleSchema"

export type ProjectScheduleSave = z.infer<typeof ProjectScheduleSaveSchema>
