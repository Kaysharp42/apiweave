import type { z } from "zod"
import type { SentCookieSchema } from "../zod-schemas/SentCookieSchema"

export type SentCookie = z.infer<typeof SentCookieSchema>
