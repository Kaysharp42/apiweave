import { z } from "zod"

/** The renderer's acknowledgement that every step up to `seq` is saved in the recording's workflow. */
export const BrowserRecordingAckSchema = z
  .object({
    recordingId: z.string().min(1).describe("The recording whose steps were saved."),
    seq: z
      .number()
      .int()
      .min(0)
      .describe("The highest step sequence number the renderer has saved; 0 acknowledges an empty recording."),
  })
  .strict()
