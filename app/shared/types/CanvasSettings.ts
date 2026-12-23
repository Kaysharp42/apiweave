import type { z } from "zod"
import type { CanvasSettingsSchema } from "../zod-schemas/CanvasSettingsSchema"

export type CanvasSettings = z.infer<typeof CanvasSettingsSchema>
