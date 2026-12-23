import type { BrowserContext, Page } from "playwright-core"
import { within } from "./capture"

/**
 * One input observer for recording. It reports the two page signals the
 * recording needs, and nothing else:
 * - `click`: a trusted left click whose path holds no Playwright recorder
 *   element (`X-PW-*`). It marks a risky input that Playwright's recorder may
 *   still hold back when the page closes.
 * - `early`: the first trusted pointer or key input in a top-level document
 *   before the recorder mode has been applied. Forged glass or a recorder
 *   hook alone does not suppress it; only a `__pw_recorderState` reply whose
 *   mode is `recording` does.
 *
 * The binding accepts exactly one argument from that closed set and never
 * answers the page with data. Its name is random per recording.
 *
 * M7's listener observer should extend this module, not add another one.
 */
export type InputSignal = "click" | "early"

const SEED_BUDGET_MS = 1_000

/** In the frame: install listeners once per document. Object methods keep the function self-contained in the page. */
function installInputObserverInPage(bindingName: string): void {
  const key = `apiweave.recording.inputObserver:${bindingName}`
  const symbol = Symbol.for(key)
  let modeApplied = false
  try {
    Object.defineProperty(globalThis, symbol, {
      value() {
        return modeApplied
      },
      enumerable: false,
      configurable: false,
      writable: false,
    })
  } catch {
    return
  }

  let earlySent = false

  // Only the top-level document reports early input, so only it wraps
  // Playwright's private recorder-state binding (pinned to Playwright
  // 1.64.1). PollingRecorder awaits __pw_recorderState() and applies the
  // mode in the same microtask checkpoint, so observing the reply promise
  // with the captured then() proves recording will be active before the
  // next event task. Capture both functions now so page scripts cannot
  // change how replies are observed later.
  try {
    if (window.top === window) {
      const promiseThen = Promise.prototype.then as unknown as (
        this: unknown,
        onFulfilled: (value: unknown) => void,
        onRejected: () => void,
      ) => unknown
      const defineProperty = Object.defineProperty
      const helpers = {
        noop(): void {},
        mark(state: unknown): void {
          try {
            if (typeof state === "object" && (state as { readonly mode?: unknown }).mode === "recording") {
              modeApplied = true
            }
          } catch {
            // An unreadable reply proves nothing.
          }
        },
        install(original: (...args: unknown[]) => unknown): void {
          defineProperty(window, "__pw_recorderState", {
            value(this: unknown, ...args: unknown[]): unknown {
              const result = original.apply(this, args)
              try {
                promiseThen.call(result, helpers.mark, helpers.noop)
              } catch {
                // A reply that cannot be observed stays conservative.
              }
              return result
            },
            writable: true,
            configurable: true,
            enumerable: true,
          })
        },
      }
      const descriptor = Object.getOwnPropertyDescriptor(window, "__pw_recorderState")
      const existing = (descriptor as { readonly value?: unknown } | undefined)?.value
      if (typeof existing === "function") {
        helpers.install(existing as (...args: unknown[]) => unknown)
      } else {
        let current: unknown = existing
        defineProperty(window, "__pw_recorderState", {
          configurable: true,
          enumerable: true,
          get() {
            return current
          },
          set(value: unknown) {
            try {
              if (typeof value === "function") {
                helpers.install(value as (...args: unknown[]) => unknown)
                return
              }
              defineProperty(window, "__pw_recorderState", {
                value,
                writable: true,
                configurable: true,
                enumerable: true,
              })
            } catch {
              // A failed wrap stays conservative; leave the property as it was.
            }
          },
        })
      }
    }
  } catch {
    // Wrapping failed: leave modeApplied false (conservative) and keep observing.
  }

  const tools = {
    send(signal: InputSignal): void {
      try {
        const scope = globalThis as unknown as Record<string, unknown>
        const binding = scope[bindingName]
        if (typeof binding !== "function") return
        const answer = (binding as (value: InputSignal) => unknown).call(globalThis, signal)
        void Promise.resolve(answer).catch(() => undefined)
      } catch {
        // A missing or failed binding never affects the page.
      }
    },

    hasRecorderElement(event: Event): boolean {
      for (const node of event.composedPath()) {
        if (node instanceof Element) {
          if (node.tagName.toUpperCase().startsWith("X-PW-")) return true
        }
      }
      return false
    },
  }

  const handledClicks = new WeakSet<Event>()
  const handlers = {
    usableClick(event: Event): event is MouseEvent {
      return (
        event instanceof MouseEvent &&
        event.isTrusted &&
        event.button === 0 &&
        event.detail > 0 &&
        !tools.hasRecorderElement(event)
      )
    },

    /** Before the recorder exists, report a click for the observer's own sake. */
    click(event: Event): void {
      try {
        if (recorderState.attached) return
        if (!handlers.usableClick(event)) return
        if (handledClicks.has(event)) return
        handledClicks.add(event)
        tools.send("click")
      } catch {
        // Never block the page's own handler.
      }
    },

    /**
     * Attached once Playwright's recorder has installed its own click
     * listener, so Playwright sends its action before our risk call. Before
     * that the recorder is not listening.
     */
    recordedClick(event: Event): void {
      try {
        if (!handlers.usableClick(event)) return
        if (handledClicks.has(event)) return
        handledClicks.add(event)
        tools.send("click")
      } catch {
        // Never block the page's own handler.
      }
    },

    early(event: Event): void {
      try {
        if (earlySent || !event.isTrusted) return
        if (window.top !== window) return
        if (modeApplied) return
        earlySent = true
        tools.send("early")
      } catch {
        // Never block the page's own handler.
      }
    },

    attachAfterRecorder(): void {
      try {
        if (recorderState.attached) return
        recorderState.attached = true
        document.addEventListener("click", handlers.recordedClick, true)
      } catch {
        // A document that cannot be observed stays unobserved.
      }
    },

    recorderRefreshSet(value: unknown): void {
      try {
        Object.defineProperty(window, "__pw_refreshOverlay", {
          value,
          writable: true,
          configurable: true,
          enumerable: true,
        })
        handlers.attachAfterRecorder()
      } catch {
        // Leave the property as assigned.
      }
    },
  }

  const recorderState: { attached: boolean } = { attached: false }
  try {
    const scope = globalThis as unknown as Record<string, unknown>
    if (typeof scope["__pw_refreshOverlay"] === "function") {
      handlers.attachAfterRecorder()
    } else {
      // Playwright's polling recorder installs its listeners, then assigns
      // this function. Catch the assignment so our listener follows theirs.
      Object.defineProperty(window, "__pw_refreshOverlay", {
        configurable: true,
        enumerable: true,
        get() {
          return undefined
        },
        set(value: unknown) {
          handlers.recorderRefreshSet(value)
        },
      })
    }
  } catch {
    // Fall through to the early listener only.
  }

  try {
    document.addEventListener("click", handlers.click, true)
    document.addEventListener("pointerdown", handlers.early, true)
    document.addEventListener("keydown", handlers.early, true)
  } catch {
    // A document that cannot be observed stays unobserved.
  }
}

function isInputSignal(value: unknown): value is InputSignal {
  return value === "click" || value === "early"
}

/**
 * Install the input observer in every document and frame of `context`,
 * expose its binding, and seed the already-open frames of `openPage` too.
 */
export async function installInputObserver(
  context: BrowserContext,
  bindingName: string,
  onSignal: (page: Page, signal: InputSignal) => void,
  openPage?: Page,
): Promise<void> {
  await context.exposeBinding(bindingName, (source, ...args: unknown[]) => {
    if (args.length !== 1) return
    const signal = args[0]
    if (!isInputSignal(signal)) return
    try {
      onSignal(source.page, signal)
    } catch {
      // A recording listener failure must never break the page.
    }
  })
  await context.addInitScript(installInputObserverInPage, bindingName)
  if (openPage === undefined) return
  for (const frame of openPage.frames()) {
    await within(frame.evaluate(installInputObserverInPage, bindingName), SEED_BUDGET_MS, undefined)
  }
}

/**
 * Resolves true once the observer installed for `bindingName` reports that a
 * recording-mode reply has been applied in the page's main frame, false after
 * `budgetMs`, or promptly if the page closes, crashes or its browser
 * disconnects. The whole budget bounds the probe itself too, so a hung
 * `page.evaluate` cannot outlive it. Never throws.
 */
export async function waitForRecorder(page: Page, bindingName: string, budgetMs: number): Promise<boolean> {
  const deadline = Date.now() + Math.max(0, budgetMs)
  let finished = false
  let stopRequested = false
  let signalStop: (() => void) | null = null
  const stopped = new Promise<void>((resolve) => {
    signalStop = resolve
  })
  const stop = (): void => {
    if (finished || stopRequested) return
    stopRequested = true
    signalStop?.()
  }
  const browser = page.context().browser()
  page.once("close", stop)
  page.once("crash", stop)
  browser?.once("disconnected", stop)
  const isStopped = (): boolean =>
    stopRequested || page.isClosed() || (browser !== null && !browser.isConnected())
  try {
    while (!isStopped()) {
      const remaining = deadline - Date.now()
      if (remaining < 0) return false
      let probe: Promise<"ready" | "absent" | "failed">
      try {
        probe = page
          .evaluate((name: string): boolean => {
            try {
              const symbol = Symbol.for(`apiweave.recording.inputObserver:${name}`)
              const descriptor = Object.getOwnPropertyDescriptor(globalThis, symbol)
              if (descriptor === undefined) return false
              const inspect = descriptor.value
              if (typeof inspect !== "function") return false
              return (inspect as () => unknown).call(globalThis) === true
            } catch {
              return false
            }
          }, bindingName)
          .then(
            (applied): "ready" | "absent" => (applied === true ? "ready" : "absent"),
            (): "failed" => "failed",
          )
      } catch {
        probe = Promise.resolve("failed" as const)
      }
      const answer = await within(
        Promise.race([probe, stopped.then(() => "stopped" as const)]),
        remaining,
        "timeout" as const,
      )
      if (answer === "ready") return true
      if (answer === "stopped" || isStopped()) return false
      const left = deadline - Date.now()
      if (left <= 0) return false
      await within(new Promise<void>((resolve) => setTimeout(resolve, Math.min(25, left))), left, undefined)
    }
    return false
  } finally {
    finished = true
    page.off("close", stop)
    page.off("crash", stop)
    browser?.off("disconnected", stop)
  }
}
