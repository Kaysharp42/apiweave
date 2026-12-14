import { z } from "zod"

/**
 * One cookie an http-request node's request carried: its name and where it
 * came from, never its value. `jar` is the run's cookie jar; `node` is the
 * request's own Cookie header (the Cookies tab, a Cookie header row, or a
 * script) — which wins over the jar's cookie of the same name.
 */
export const SentCookieSchema = z
  .object({
    name: z.string().min(1),
    source: z.enum(["jar", "node"]),
  })
  .strict()
