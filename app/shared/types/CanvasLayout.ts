import type { z } from "zod"
import type { CanvasLayoutSchema } from "../zod-schemas/CanvasLayoutSchema"

export type CanvasLayout = z.infer<typeof CanvasLayoutSchema>
