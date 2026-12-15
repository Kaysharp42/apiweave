import type { z } from "zod"
import type { RunWorkflowEditMarkerSchema } from "../zod-schemas/RunWorkflowEditMarkerSchema"

export type RunWorkflowEditMarker = z.infer<typeof RunWorkflowEditMarkerSchema>
