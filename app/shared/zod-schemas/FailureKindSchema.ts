import { z } from "zod"

/** Why a step failed, in one word that never carries a value, a name or an address. */
export const FailureKindSchema = z.enum([
  "status",
  "check",
  "no_answer",
  "timeout",
  "element_not_found",
  "element_not_ready",
  "page",
  "script",
  "called_workflow",
  "could_not_start",
  "other",
])
