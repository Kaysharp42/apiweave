import { z } from "zod"
import { CanvasLayoutSchema } from "./CanvasLayoutSchema"

/** What a graph write tells an agent about the canvas arrangement. */
export const McpLayoutReportSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("pending"), reminder: z.string() }).strict(),
  z
    .object({
      status: z.literal("applied"),
      type: CanvasLayoutSchema,
      chapters: z.array(
        z
          .object({
            groupId: z.string().min(1),
            name: z.string(),
            nodeCount: z.number().int().nonnegative(),
            autoNamed: z.boolean(),
          })
          .strict(),
      ),
      chaptersTotal: z.number().int().nonnegative(),
      removedChapters: z.number().int().nonnegative(),
    })
    .strict(),
])
