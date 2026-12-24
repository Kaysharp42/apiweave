import type { z } from "zod"
import type { RunFilmPartSchema } from "../zod-schemas/RunFilmPartSchema"

export type RunFilmPart = z.infer<typeof RunFilmPartSchema>
