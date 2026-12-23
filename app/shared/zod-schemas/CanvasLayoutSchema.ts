import { z } from "zod"

/** How auto-layout arranges a workflow: wrapped like text, as folded chapters, or as one long line. */
export const CanvasLayoutSchema = z.enum(["rows", "map", "line"])
