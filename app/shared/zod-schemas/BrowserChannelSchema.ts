import { z } from "zod"

/**
 * Which browser runs `browser` nodes: Google Chrome, Microsoft Edge, or the
 * Chromium or Firefox build Playwright downloads. Playwright cannot drive an
 * ordinary Firefox.
 */
export const BrowserChannelSchema = z.enum(["chrome", "msedge", "chromium", "firefox"])
