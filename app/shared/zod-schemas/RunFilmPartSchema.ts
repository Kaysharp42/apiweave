import { z } from "zod"
import { RunFilmNoteCodeSchema } from "./RunFilmNoteCodeSchema"

/** One workflow of a film: the only one of a run's, or one of a project run's, in run order. */
export const RunFilmPartSchema = z
  .object({
    workflowId: z.string().min(1),
    name: z.string().min(1),
    /** Its own run; null when it never started. */
    runId: z.string().min(1).nullable(),
    /** A cancelled workflow did not run to its end, so it is `not-run`, whatever steps it has. */
    outcome: z.enum(["passed", "failed", "not-run"]),
    /** What there is to say about it in one line: what failed, or why it did not run. */
    note: z.string().nullable(),
    /** Only on a workflow that did not run, or not to its end. */
    noteCode: RunFilmNoteCodeSchema.optional(),
  })
  .strict()
