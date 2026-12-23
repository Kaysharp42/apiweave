import type { BrowserChannel } from "@shared/types/BrowserChannel"
import { AUTO_CHANNELS } from "@shared/browser/auto_channels"
import { launchChannel } from "./launch_channel"

/** Tried in the order Settings > Browser lists them. */
const CHANNELS: readonly BrowserChannel[] = [...AUTO_CHANNELS, "firefox"]

/**
 * The longest one browser may take to prove it starts. All are tried at once
 * — Playwright's own default of 180 seconds would leave Settings waiting
 * minutes on a browser that hangs instead of failing.
 */
const LAUNCH_TIMEOUT_MS = 15_000

async function probe(firefoxPath: string | undefined): Promise<BrowserChannel[]> {
  const results = await Promise.all(
    CHANNELS.map(async (channel) => {
      try {
        const browser = await launchChannel(channel, {
          headless: true,
          timeout: LAUNCH_TIMEOUT_MS,
          ...(channel === "firefox" && firefoxPath !== undefined ? { executablePath: firefoxPath } : {}),
        })
        try {
          return channel
        } finally {
          await browser.close().catch(() => undefined)
        }
      } catch {
        return undefined
      }
    }),
  )
  return results.filter((channel): channel is BrowserChannel => channel !== undefined)
}

/**
 * How long a non-empty result is trusted. Installing a browser is rare and the
 * Settings panel has a "Check again" button, so a minute keeps tab switches free
 * while an install still shows up soon on its own.
 */
const CACHE_TTL_MS = 60_000

let cached: { readonly at: number; readonly installed: BrowserChannel[] } | null = null
let inflight: Promise<BrowserChannel[]> | null = null

export interface DetectOptions {
  /** Skip the cache and any detection already running: the user asked to look again. */
  readonly force?: boolean
  /** The Playwright Firefox executable installed in APIWeave's own browsers folder. */
  readonly firefoxPath?: string
}

/**
 * Which supported browsers start on this machine, in preference order.
 *
 * The only honest test is a launch: an installed Chrome can still be blocked by
 * policy, and Playwright's Chromium and Firefox exist only after their
 * Playwright install command. `launchChannel` picks each channel's own engine;
 * Playwright is loaded lazily, like the run session does, so nothing pays for
 * it until Settings > Browser asks.
 *
 * Results are cached for a minute, overlapping calls share one in-flight
 * detection, and `force` bypasses both.
 */
export function detectInstalledBrowsers(options: DetectOptions = {}): Promise<BrowserChannel[]> {
  if (options.force !== true) {
    if (cached !== null && Date.now() - cached.at < CACHE_TTL_MS) return Promise.resolve([...cached.installed])
    if (inflight !== null) return inflight.then((installed) => [...installed])
  }
  let run: Promise<BrowserChannel[]>
  run = probe(options.firefoxPath).then(
    (installed) => {
      // A newer detection or an invalidation took over: this result is stale.
      if (inflight === run) {
        inflight = null
        // An empty list is not kept: no browser yet usually means one is about to be installed.
        cached = installed.length > 0 ? { at: Date.now(), installed } : null
      }
      return installed
    },
    (cause: unknown) => {
      if (inflight === run) inflight = null
      throw cause
    },
  )
  inflight = run
  return run
}

/** Forget what was found, and ignore a detection still running. Called when a run's browser fails to start. */
export function invalidateInstalledBrowsers(): void {
  cached = null
  inflight = null
}
