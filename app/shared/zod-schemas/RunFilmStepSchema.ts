import { z } from "zod"
import { RunFilmCheckSchema } from "./RunFilmCheckSchema"
import { RunFilmNoteCodeSchema } from "./RunFilmNoteCodeSchema"

/** One step of a run film. Never a body, a header or a query string: a film is a file that leaves the app. */
export const RunFilmStepSchema = z
  .object({
    /** Unique in the film; a called workflow's steps carry their own run's id. */
    id: z.string().min(1),
    /** Index of its workflow in the film's parts. */
    part: z.number().int().nonnegative(),
    /** The node on the watched workflow's canvas: for a called workflow's step, the node that called it. */
    nodeId: z.string().min(1),
    name: z.string().min(1),
    type: z.string().min(1),
    outcome: z.enum(["passed", "failed", "not-run"]),
    durationMs: z.number().int().nonnegative(),
    caption: z.string().min(1),
    request: z.object({ method: z.string(), host: z.string(), path: z.string() }).strict().nullable(),
    statusCode: z.number().int().nullable(),
    /** What the status code is called, such as `Created`. */
    statusText: z.string().nullable(),
    /** How many times a request was sent: above 1 when it was retried. */
    attempts: z.number().int().positive(),
    /** A browser step's page after it, as host and path: never its query string. */
    page: z.string().nullable(),
    checks: z.array(RunFilmCheckSchema),
    /** Names of the variables the step saved, never their values. */
    saved: z.array(z.string()),
    /** Why the step failed or did not run. */
    note: z.string().nullable(),
    /** Only on a step that did not run. */
    noteCode: RunFilmNoteCodeSchema.optional(),
    screenshotId: z.string().min(1).nullable(),
    /** The step's moving pictures. They may be deleted since; the screenshot then stands in. */
    footageId: z.string().min(1).nullable(),
  })
  .strict()
