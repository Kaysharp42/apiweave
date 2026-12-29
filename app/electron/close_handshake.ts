/**
 * The quit handshake with the renderer, kept free of Electron so it can be
 * tested: before the window closes or the app quits, the renderer flushes its
 * pending auto-save and asks the user about anything still unsaved.
 */

/** The one window's side of the handshake, as main sees it. */
export interface CloseRequestTarget {
  /** False once the page is destroyed or crashed: nobody is left to ask. */
  readonly alive: () => boolean
  readonly request: () => void
  /** Subscribes to the renderer's answers; returns the unsubscribe. */
  readonly listen: (handlers: {
    readonly ack: () => void
    readonly reply: (proceed: boolean) => void
    readonly gone: () => void
  }) => () => void
}

/**
 * How long a renderer has to acknowledge the request. Only the ack is timed:
 * once a live page has it, it may be showing the user a Save / Discard /
 * Cancel question, and no timer may close the window under that.
 */
export const CLOSE_ACK_TIMEOUT_MS = 5000

/** Resolves whether the window may close. A dead or hung renderer means yes. */
export function askRendererToClose(
  target: CloseRequestTarget,
  ackTimeoutMs: number = CLOSE_ACK_TIMEOUT_MS,
): Promise<boolean> {
  if (!target.alive()) return Promise.resolve(true)
  return new Promise((resolve) => {
    let done = false
    const finish = (proceed: boolean): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      unsubscribe()
      resolve(proceed)
    }
    const timer = setTimeout(() => finish(true), ackTimeoutMs)
    const unsubscribe = target.listen({
      ack: () => clearTimeout(timer),
      reply: finish,
      gone: () => finish(true),
    })
    target.request()
  })
}

/**
 * Browser tabs first, then the window: a tab cannot be asked, and once the app has ended it cannot
 * save, so the app's own user is asked whether to go on.
 */
export async function askTabsThenWindow(
  tabsUnsaved: boolean,
  goOnWithout: () => Promise<boolean>,
  askWindow: () => Promise<boolean>,
): Promise<boolean> {
  if (tabsUnsaved && !(await goOnWithout())) return false
  return askWindow()
}

/**
 * Gates quitting on one handshake at a time. `mayQuit` answers whether the
 * close or quit in progress can go ahead now; when it cannot, the caller
 * cancels that one and the gate quits again itself once the renderer agrees.
 * After that the gate stays open, so later passes through `before-quit` and
 * the window's `close` skip the prompt instead of asking again. The quit
 * coordinator still holds `before-quit` while asynchronous shutdown drains.
 * A caller that quits some other way — installing an update — passes that as
 * `then`, so the user is asked before anything irreversible starts.
 */
export function createQuitGate(
  ask: () => Promise<boolean>,
  quit: () => void,
): (then?: () => void) => boolean {
  let open = false
  let asking = false
  return (then = quit) => {
    if (open) return true
    if (!asking) {
      asking = true
      void ask().then((proceed) => {
        asking = false
        if (!proceed) return
        open = true
        then()
      })
    }
    return false
  }
}

/** The work a quit drains after the renderer gate has opened. */
export interface QuitLifecycle {
  /** Starts every asynchronous shutdown and returns the promises to wait for. */
  readonly shutdown: () => readonly Promise<unknown>[]
  /** Releases synchronous resources once every shutdown promise has settled. */
  readonly close: () => void
  /** Asks the application to quit after close has run. */
  readonly quit: () => void
}

/**
 * Coordinates the asynchronous part of a quit. Returns whether a `before-quit`
 * pass may proceed; false means the caller must call `event.preventDefault()`.
 *
 * Once shutdown starts, every repeated pass is also refused until all shutdown
 * promises have settled and `close` has run. Letting a repeated pass through on
 * an "already quitting" flag would let Electron exit before services finish
 * and before the database closes. Only the pass after `close` is allowed.
 */
export function createQuitCoordinator(lifecycle: QuitLifecycle): () => boolean {
  let phase: "idle" | "draining" | "ready" = "idle"
  return () => {
    if (phase === "ready") return true
    if (phase === "draining") return false
    phase = "draining"
    const pending = lifecycle.shutdown()
    if (pending.length === 0) {
      lifecycle.close()
      phase = "ready"
      return true
    }
    void Promise.allSettled(pending).finally(() => {
      lifecycle.close()
      phase = "ready"
      lifecycle.quit()
    })
    return false
  }
}
