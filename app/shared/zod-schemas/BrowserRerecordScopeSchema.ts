import { z } from "zod"

/**
 * The exact steps a re-record from a node replaces, captured when it starts.
 * Consumers refuse to remove anything unless the current graph still matches
 * it, so a reload, a stale answer or an edit made during the replay cannot
 * delete user actions or reinsert replaced ones.
 */
export const BrowserRerecordScopeSchema = z
  .object({
    predecessorId: z.string().min(1).describe("The node before the replaced chain, to which the recorded steps are joined."),
    replacedIds: z
      .array(z.string().min(1))
      .min(1)
      .describe("The browser steps replaced from here on, in chain order; each appears once."),
    successorId: z.string().min(1).nullable().describe("The node after the replaced chain, or null when nothing follows it."),
    frameId: z.string().min(1).nullable().describe("The original recording frame of the step being re-recorded, or null."),
    digest: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .describe("Lowercase SHA-256 hex digest of the replaced steps' persisted action data."),
  })
  .strict()
  .superRefine((scope, context) => {
    const seen = new Set<string>()
    scope.replacedIds.forEach((id, index) => {
      if (seen.has(id)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["replacedIds", index],
          message: "Each replaced step may appear only once.",
        })
      }
      seen.add(id)
    })
  })
