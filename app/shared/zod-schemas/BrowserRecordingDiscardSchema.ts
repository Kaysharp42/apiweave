import { z } from "zod"

/** The canvas discarded the recording into a workflow, so main drops that recording's steps. */
export const BrowserRecordingDiscardSchema = z
  .object({
    workspaceId: z.string().min(1),
    workflowId: z.string().min(1),
  })
  .strict()
