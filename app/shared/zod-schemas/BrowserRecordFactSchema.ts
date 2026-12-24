import { z } from "zod"

/** One text a table row, list item or card shows. */
export const BrowserRecordFactSchema = z
  .object({
    text: z.string().min(1).max(2_048).describe("One whole piece of text, such as a cell's. Typed values, chosen options and button labels are not looked at. Supports `{{env.X}}` and `{{variables.X}}` placeholders."),
    column: z
      .union([z.string().min(1).max(200), z.number().int().min(1).max(1_000)])
      .optional()
      .describe("Where the text must be. For a table row: its column, by its header, or by its number from 1 when it has none. For a list item or card: which of its parts, by number from 1."),
  })
  .strict()
