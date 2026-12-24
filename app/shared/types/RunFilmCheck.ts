import type { z } from "zod"
import type { RunFilmCheckSchema } from "../zod-schemas/RunFilmCheckSchema"

export type RunFilmCheck = z.infer<typeof RunFilmCheckSchema>
