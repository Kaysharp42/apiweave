import { z } from "zod"

/** How a workflow's browser presents itself, so a check recorded on one machine passes on another. */
export const WorkflowBrowserSettingsSchema = z
  .object({
    locale: z.string().regex(/^[a-z]{2,3}(-[A-Z][a-z]{3})?(-([A-Z]{2}|\d{3}))?$/, 'Use a language tag such as "fr-FR".').optional(),
    timezoneId: z.string().max(64).regex(/^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/, 'Use a time zone name such as "Europe/Paris".').optional(),
  })
  .strict()
