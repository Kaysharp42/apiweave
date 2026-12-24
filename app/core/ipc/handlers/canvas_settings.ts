import { CanvasSettingsSchema } from "@shared/zod-schemas/CanvasSettingsSchema"
import type { IpcRouter } from "../router"
import type { CanvasSettingsService } from "../../services/canvas_settings_service"
import { NoInput } from "./common"

/**
 * Settings > Canvas. Deliberately not published in `core/mcp/tools.ts`: an agent
 * picks a layout per workflow and never changes the user's default.
 */
export function registerCanvasSettingsHandlers(router: IpcRouter, settings: CanvasSettingsService): void {
  router.register("canvasSettings", "get", {
    input: NoInput,
    output: CanvasSettingsSchema,
    handle: async () => settings.get(),
  })
  router.register("canvasSettings", "set", {
    input: CanvasSettingsSchema,
    output: CanvasSettingsSchema,
    handle: async (input) => settings.save(input),
  })
}
