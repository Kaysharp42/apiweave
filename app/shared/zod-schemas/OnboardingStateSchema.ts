import { z } from "zod"

/** What the profile still has to offer — see `OnboardingState`. */
export const OnboardingStateSchema = z
  .object({
    setupPending: z.boolean(),
    release: z
      .object({
        from: z.string().nullable(),
        to: z.string(),
        noticeVisible: z.boolean(),
      })
      .strict()
      .nullable(),
    savedSettings: z.array(z.string()),
  })
  .strict()
