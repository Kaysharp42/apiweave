import { setTimeout as delay } from "node:timers/promises"
import type { BrowserContext, Frame, Page } from "playwright-core"

/** A tab or window as Playwright's server half holds it, from the moment the browser creates it. */
interface ServerWindow {
  readonly delegate: { closePage(runBeforeUnload: boolean): Promise<void> }
}

/** The server half of a browser context. `page` fires once for each window, even one that has closed by then. */
interface ServerContext {
  possiblyUninitializedPages(): readonly ServerWindow[]
  on(event: "page", listener: (opened: ServerWindow) => void): unknown
}

/** How often closing looks again, and how long it gives a window before asking once more. */
const LOOK_AGAIN_MS = 10
const ASK_AGAIN_MS = 250
/** How long none may appear after one was closed: a closed popup's own popup can be listed only after it is gone. */
const QUIET_MS = 500
/** How long a closed page waits for the browser to report it has gone, before accepting it closed itself. */
const DISCONNECT_WAIT_MS = 500
/** How long a page that raised `crash` has to answer something trivial. */
const ANSWER_MS = 1_000

/** A window that opened is still open after every attempt to close it. */
export class WindowStillOpenError extends Error {
  public constructor() {
    super("a tab or window could not be closed")
    this.name = "WindowStillOpenError"
  }
}

/**
 * The page no longer answers after a crash: its own, or in Chromium that of a
 * cross-site iframe, after which Playwright runs nothing more in the page.
 */
export class PageCrashedError extends Error {
  public constructor() {
    super("the page crashed")
    this.name = "PageCrashedError"
  }
}

/**
 * The page a run's steps drive, and every other tab or window opened beside
 * it. Playwright's public events hold a window back until its first response,
 * and `page.close()` sends its command only once, which Chromium drops when it
 * lands beside a navigation. So the list and the close come from Playwright's
 * server half, which knows a window as soon as the browser creates it.
 * It acts only when asked: a page handed over to the user is left alone.
 */
export class PageTracker {
  private readonly context: ServerContext
  private readonly main: ServerWindow
  /** Windows already counted, so each is reported once. */
  private readonly known: WeakSet<ServerWindow>
  private opened = false
  private crashed = false

  /** Create it as soon as `page` exists, before anything can open another. */
  public constructor(public readonly page: Page) {
    this.context = serverHalf<ServerContext>(page.context())
    this.main = serverHalf<ServerWindow>(page)
    this.known = new WeakSet([this.main])
    // The list misses a window that opened and closed between two looks.
    this.context.on("page", (opened) => this.count(opened))
    page.on("crash", () => (this.crashed = true))
  }

  /**
   * Close every other window and say whether one opened since the last call,
   * even one that has closed again. Resolves only once none is left, at once
   * when there was none. Throws {@link WindowStillOpenError} when one is still
   * open after `timeoutMs`, and a plain error when the page closes first.
   */
  public async closeOpened(timeoutMs: number): Promise<boolean> {
    const deadline = Date.now() + timeoutMs
    const asked = new Map<ServerWindow, number>()
    let quietUntil = 0
    try {
      for (let open = this.others(); open.length > 0 || Date.now() < Math.min(quietUntil, deadline); open = this.others()) {
        this.assertAlive()
        if (open.length > 0) {
          if (Date.now() >= deadline) throw new WindowStillOpenError()
          quietUntil = Date.now() + QUIET_MS
        }
        for (const window of open) {
          this.count(window)
          if (Date.now() - (asked.get(window) ?? 0) < ASK_AGAIN_MS) continue
          asked.set(window, Date.now())
          // Never awaited: only the list says whether it closed.
          window.delegate.closePage(false).catch(() => undefined)
        }
        await delay(LOOK_AGAIN_MS)
      }
      await this.assertRunning()
      return this.opened
    } finally {
      this.opened = false
    }
  }

  /** While closing, both the browser and the page must still be there. */
  private assertAlive(): void {
    if (this.page.isClosed() || this.page.context().browser()?.isConnected() === false) throw new Error("the browser was closed")
  }

  /** Final check: wait out a late disconnect after a self-close, then validate a crash hint. */
  private async assertRunning(): Promise<void> {
    if (this.page.isClosed()) {
      const closing = Date.now() + DISCONNECT_WAIT_MS
      while (this.page.context().browser()?.isConnected() !== false && Date.now() < closing) await delay(LOOK_AGAIN_MS)
    }
    if (this.page.context().browser()?.isConnected() === false) throw new Error("the browser was closed")
    if (this.crashed) {
      if (!(await this.pageAnswers())) throw new PageCrashedError()
      this.crashed = false
    }
  }

  private async pageAnswers(): Promise<boolean> {
    const deadline = Date.now() + ANSWER_MS
    while (Date.now() < deadline) {
      let timer: ReturnType<typeof setTimeout> | undefined
      const timeout = new Promise<"timeout">((resolve) => {
        timer = setTimeout(() => resolve("timeout"), Math.max(1, deadline - Date.now()))
      })
      try {
        const outcome = await Promise.race([
          this.page.evaluate(() => true).then(
            () => "answered" as const,
            (error: unknown) =>
              error instanceof Error && /Execution context was destroyed|Cannot find context with specified id/i.test(error.message)
                ? ("navigated" as const)
                : ("failed" as const),
          ),
          timeout,
        ])
        if (outcome === "answered") return true
        if (outcome === "failed") return false
      } finally {
        if (timer !== undefined) clearTimeout(timer)
      }
      await delay(Math.min(LOOK_AGAIN_MS, Math.max(0, deadline - Date.now())))
    }
    return false
  }

  private others(): readonly ServerWindow[] {
    return this.context.possiblyUninitializedPages().filter((window) => window !== this.main)
  }

  private count(window: ServerWindow): void {
    if (this.known.has(window)) return
    this.known.add(window)
    this.opened = true
  }
}

/**
 * Playwright keeps the server half of its objects private (`_connection.toImpl`),
 * so `playwright-core` stays pinned to an exact version and `page_tracker.test.ts`
 * reads it from real browsers.
 */
export function serverHalf<T>(object: Page | BrowserContext | Frame): T {
  return (object as unknown as { readonly _connection: { toImpl(object: unknown): T } })._connection.toImpl(object)
}
