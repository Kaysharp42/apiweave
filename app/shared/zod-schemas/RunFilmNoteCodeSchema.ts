import { z } from "zod"

/**
 * Why a step or a workflow of a film did not run, as a fixed word for programs;
 * `note` says the same to people.
 */
export const RunFilmNoteCodeSchema = z.enum(["earlier-failure", "not-in-rerun", "cancelled", "interrupted", "not-on-path"])
