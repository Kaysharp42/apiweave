import { z } from "zod"

/** What an HTTP step does when an extractor finds no value: `warn` passes it with a warning, `fail` fails it. */
export const ExtractorMissModeSchema = z.enum(["warn", "fail"])
