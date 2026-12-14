import { z } from "zod"

/**
 * What one remote Swagger/OpenAPI refresh imported, counted per definition.
 *
 * A Swagger UI page can advertise several definitions and each one is fetched
 * and parsed on its own, so a refresh either imports a definition whole or
 * skips it whole — `failedDefinitionCount` is the only place a partial failure
 * (some definitions imported, some did not) is recorded.
 */
export const SwaggerRefreshStatsSchema = z
  .object({
    totalEndpoints: z.number().int().nonnegative(),
    definitionCount: z.number().int().nonnegative(),
    failedDefinitionCount: z.number().int().nonnegative(),
  })
  .strict()
