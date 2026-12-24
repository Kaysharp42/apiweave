import type { z } from "zod"
import type { RunFilmSchema } from "../zod-schemas/RunFilmSchema"

export type RunFilm = z.infer<typeof RunFilmSchema>
