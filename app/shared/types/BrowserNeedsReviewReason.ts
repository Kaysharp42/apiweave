import type { z } from "zod"
import type { BrowserNeedsReviewReasonSchema } from "../zod-schemas/BrowserNodeDataSchema"

export type BrowserNeedsReviewReason = z.infer<typeof BrowserNeedsReviewReasonSchema>
