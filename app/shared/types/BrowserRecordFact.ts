import type { z } from "zod"
import type { BrowserRecordFactSchema } from "../zod-schemas/BrowserRecordFactSchema"

export type BrowserRecordFact = z.infer<typeof BrowserRecordFactSchema>
