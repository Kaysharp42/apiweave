import type { z } from "zod"
import type { RunOperationLatencySlotSchema } from "../zod-schemas/RunOperationLatencySlotSchema"

export type RunOperationLatencySlot = z.infer<typeof RunOperationLatencySlotSchema>
