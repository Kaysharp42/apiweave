import type { Frame, Page, Request } from "playwright-core"

/** The request types a step waits for; a page's images, fonts and media do not hold it. */
const AWAITED_TYPES: ReadonlySet<string> = new Set(["document", "fetch", "xhr", "script"])
/** How long the page must have no awaited request open for the wait to end. */
const QUIET_MS = 50

/**
 * Runs `action`, then waits for the requests that begin during or after it:
 * until none is open for 50 ms, or `maxMs`, whichever comes first. `maxMs`
 * starts when `action` ends.
 *
 * Only requests that arrive while `action` runs or after it count; a request
 * already hanging before the call does not hold it. When a frame commits a new
 * document, the requests the old page started in it, in its child frames or in
 * detached frames are forgotten. A closed
 * or crashed page ends the wait at once with `stillOpen: false`. Listeners are
 * always removed; if `action` throws, its error propagates without waiting.
 */
export async function runAndWait<T>(
  page: Page,
  action: () => Promise<T>,
  maxMs: number,
): Promise<{ readonly value: T; readonly stillOpen: boolean }> {
  const open = new Set<Request>()
  const documents = new Set<Frame>()
  let changed: () => void = () => undefined
  let stopped = false
  const wake = (): void => changed()
  const onRequest = (request: Request): void => {
    if (!AWAITED_TYPES.has(request.resourceType())) return
    open.add(request)
    if (request.resourceType() === "document") documents.add(request.frame())
    wake()
  }
  const onDone = (request: Request): void => {
    if (open.delete(request)) wake()
  }
  const onNavigated = (frame: Frame): void => {
    if (!documents.delete(frame)) return
    for (const request of open) {
      if (request.resourceType() !== "document" && within(request.frame(), frame)) open.delete(request)
    }
    wake()
  }
  const onStop = (): void => {
    stopped = true
    open.clear()
    wake()
  }
  if (page.isClosed()) stopped = true
  // fallow-ignore-next-line code-duplication -- the paired on/off listener lists must stay in sync.
  page.on("request", onRequest)
  page.on("requestfinished", onDone)
  page.on("requestfailed", onDone)
  page.on("framenavigated", onNavigated)
  page.on("close", onStop)
  page.on("crash", onStop)
  try {
    const value = await action()
    const deadline = Date.now() + Math.max(0, maxMs)
    for (;;) {
      if (stopped) return { value, stillOpen: false }
      const left = deadline - Date.now()
      if (left <= 0) return { value, stillOpen: open.size > 0 }
      const delay = open.size === 0 ? Math.min(QUIET_MS, left) : left
      const moved = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), delay)
        changed = () => {
          clearTimeout(timer)
          resolve(true)
        }
      })
      changed = () => undefined
      if (stopped) return { value, stillOpen: false }
      if (!moved && open.size === 0) return { value, stillOpen: false }
    }
  } finally {
    page.off("request", onRequest)
    page.off("requestfinished", onDone)
    page.off("requestfailed", onDone)
    page.off("framenavigated", onNavigated)
    page.off("close", onStop)
    page.off("crash", onStop)
  }
}

/** Whether `frame` is `root`, inside it, or detached from a parent it can no longer name. */
function within(frame: Frame | null, root: Frame): boolean {
  for (let at = frame; at !== null; at = at.parentFrame()) if (at === root) return true
  return frame !== null && frame.isDetached()
}
