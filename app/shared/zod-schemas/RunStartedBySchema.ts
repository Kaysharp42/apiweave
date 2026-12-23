import { z } from "zod"

/**
 * Who started a run, recorded when it is queued.
 *
 * - `user`: the user, from the app (the canvas, a data-driven or load run).
 * - `agent`: an MCP client, named by its client name.
 * - `project`: one workflow of a project run; `agent` is set when an agent started that project run.
 * - `call`: a Call Workflow node's sub-run, inside the run that called it.
 *
 * Null on a run recorded before this was tracked.
 */
export const RunStartedBySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("user") }).strict(),
  z.object({ kind: z.literal("agent"), name: z.string().min(1) }).strict(),
  z
    .object({ kind: z.literal("project"), projectRunId: z.string().min(1), agent: z.string().min(1).optional() })
    .strict(),
  z.object({ kind: z.literal("call"), parentRunId: z.string().min(1) }).strict(),
])
