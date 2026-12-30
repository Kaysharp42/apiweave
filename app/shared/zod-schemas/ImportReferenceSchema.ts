import { z } from "zod"

/** A value of the person's own that an imported file asks for, such as `{{secrets.API_TOKEN}}`. */
export const ImportReferenceSchema = z
  .object({
    /** The text between the braces, such as `secrets.API_TOKEN`: what `keep` names. */
    reference: z.string(),
    places: z.array(z.enum(["address", "headers", "query", "cookies", "body"])),
    /** How many requests of the file ask for it. */
    requests: z.number().int().nonnegative(),
    /** The servers the value is sent to, where the file says. */
    hosts: z.array(z.string()),
    /** How many of the requests send it to a server that the file does not say. */
    unknownServer: z.number().int().nonnegative(),
  })
  .strict()
