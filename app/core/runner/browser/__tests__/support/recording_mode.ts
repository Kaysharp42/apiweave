import type { Page } from "playwright-core"
import { within } from "../../capture"

const OBSERVER_SYMBOL_PREFIX = "apiweave.recording.inputObserver:"
const POLL_MS = 25

/**
 * Test-only readiness check: wait until the input observer in this document
 * reports that Playwright's recording mode has been applied. Bounded by `ms`
 * and throws a fixed message that never includes page contents.
 */
export async function waitForRecordingMode(page: Page, ms: number): Promise<void> {
  const deadline = Date.now() + Math.max(0, ms)
  while (Date.now() < deadline) {
    const remaining = deadline - Date.now()
    const ready = await within(
      page.evaluate((prefix) => {
        for (const symbol of Object.getOwnPropertySymbols(globalThis)) {
          if (symbol.description?.startsWith(prefix) !== true) continue
          const modeApplied = (globalThis as unknown as Record<symbol, unknown>)[symbol]
          if (typeof modeApplied !== "function") continue
          try {
            if ((modeApplied as () => unknown).call(globalThis) === true) return true
          } catch {
            // A document mid-navigation is not ready.
          }
        }
        return false
      }, OBSERVER_SYMBOL_PREFIX),
      remaining,
      false,
    )
    if (ready) return
    const left = deadline - Date.now()
    if (left <= 0) break
    await within(
      new Promise<void>((resolve) => setTimeout(resolve, Math.min(POLL_MS, left))),
      left,
      undefined,
    )
  }
  throw new Error(`timed out after ${ms} ms waiting for the recording input mode to be applied`)
}
