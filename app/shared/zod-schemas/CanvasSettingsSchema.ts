import { z } from "zod"
import { CanvasLayoutSchema } from "./CanvasLayoutSchema"

/**
 * Settings > Canvas, the part the main process must read, as stored in
 * `app_settings` (`canvas.settings`): imports and agents arrange workflows too.
 */
export const CanvasSettingsSchema = z
  .object({
    defaultLayout: CanvasLayoutSchema.describe("Layout used when nothing names one."),
  })
  .strict()
