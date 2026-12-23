import type { z } from "zod"
import type { BrowserRerecordScopeSchema } from "../zod-schemas/BrowserRerecordScopeSchema"

export type BrowserRerecordScope = z.infer<typeof BrowserRerecordScopeSchema>
