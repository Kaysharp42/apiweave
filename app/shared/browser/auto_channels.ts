import type { BrowserChannel } from "../types/BrowserChannel"

/** The order Automatic tries. Never Firefox: a workflow recorded in one engine must not change engine because of what is installed. */
export const AUTO_CHANNELS: readonly BrowserChannel[] = ["chrome", "msedge", "chromium"]
