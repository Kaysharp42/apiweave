import type { z } from "zod"
import type { RunFilmStepSchema } from "../zod-schemas/RunFilmStepSchema"

export type RunFilmStep = z.infer<typeof RunFilmStepSchema>
