import type { LaunchOptions } from "playwright-core"
import type { BrowserChannel } from "@shared/types/BrowserChannel"

/** Start one channel's browser: its own engine, never another. */
export async function launchChannel(channel: BrowserChannel, options: LaunchOptions) {
  // Loaded on the first browser step, so a run without one never pays for it.
  const { chromium, firefox } = await import("playwright-core")
  if (channel === "firefox") return firefox.launch(firefoxOptions(options))
  return chromium.launch({ ...options, ...(channel === "chromium" ? {} : { channel }) })
}

/**
 * Firefox ignores a bypass of `*`, and without a proxy option it takes the
 * machine's. Only its own preference makes "no proxy for any host" true.
 */
function firefoxOptions({ proxy, ...options }: LaunchOptions): LaunchOptions {
  if (proxy === undefined) return options
  if (proxy.bypass?.split(",").includes("*")) return { ...options, firefoxUserPrefs: { "network.proxy.type": 0 } }
  return { ...options, proxy }
}
