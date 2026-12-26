import type { BrowserContext, Page } from "playwright-core"
import { installInFrames, within } from "./capture"

/** Registry key of the page-world observer, passed into both page functions. */
const OBSERVER_KEY = "apiweave.recording.scrollObserver"

/**
 * In the frame: note when the user, and not the page, scrolled the box an
 * action's element is in, and put on the recorder action how far down the
 * window that element was (0 top, 1 bottom) as `scrollTo`.
 *
 * Nothing listens to `scroll`: a trusted wheel, touch, scroll key or scrollbar
 * press remembers where each box around it stood, and the next press or key
 * compares. So a scroll by the page's own script or by focus is not counted.
 * The value is one number; no text, key or selector leaves the page.
 */
function installScrollObserverInPage(key: string): void {
  const symbol = Symbol.for(key)
  if (Object.getOwnPropertyDescriptor(globalThis, symbol) !== undefined) return
  /** Recorder calls Playwright has not finished registering, read by {@link recorderCallsRegistered}. */
  const registering = new Set<Promise<void>>()
  Object.defineProperty(globalThis, symbol, { value: () => Promise.all(registering) })

  const KEYS = ["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]
  const CONTROL = "a,button,input,select,textarea,summary,[role]"
  const before = new Map<Element, number>()
  let last: { readonly element: Element; readonly at: number } | null = null
  let pressAt: number | null = null

  const h = {
    parent(element: Element): Element | null {
      return element.assignedSlot ?? element.parentElement ?? ((element.getRootNode() as Partial<ShadowRoot>).host ?? null)
    },
    /** The boxes that move `element` when they scroll, from the inside out; a fixed element is not moved by those around it. */
    boxes(element: Element): Element[] {
      const found: Element[] = []
      const root = document.scrollingElement
      for (let current: Element | null = element; current !== null; current = h.parent(current)) {
        if (current !== root && current.scrollHeight > current.clientHeight && /auto|scroll/.test(getComputedStyle(current).overflowY)) {
          found.push(current)
        }
        if (getComputedStyle(current).position === "fixed") return found
      }
      if (root !== null) found.push(root)
      return found
    },
    remember(element: Element): void {
      for (const box of h.boxes(element)) if (!before.has(box)) before.set(box, box.scrollTop)
    },
    editable(element: Element): boolean {
      return element.matches("input,select,textarea") || (element instanceof HTMLElement && element.isContentEditable)
    },
    /** The control the user meant by touching `touched`, such as the button around an icon. */
    control(touched: Element): Element {
      for (let current: Element | null = touched; current !== null; current = h.parent(current)) {
        if (current.matches(CONTROL)) return current
      }
      return touched
    },
    /** Whether pressing `key` on `touched` scrolls the page or a box rather than pressing a control or typing. */
    scrolls(key: string, touched: Element): boolean {
      if (!KEYS.includes(key) || h.editable(touched)) return false
      return key !== " " || !h.control(touched).matches(CONTROL)
    },
    /** The user presses or types on `touched`: was a box around it scrolled since anything was last used? */
    acts(touched: Element): boolean {
      const element = h.control(touched)
      const moved = h.boxes(element).filter((box) => before.has(box) && before.get(box) !== box.scrollTop)
      // Every note ends, not only those of the boxes around it: the next element may belong to this one,
      // such as an item of a fixed header's menu, which the scroll did not bring into view.
      before.clear()
      const rect = element.getBoundingClientRect()
      if (moved.length > 0) {
        const height = innerHeight > 0 ? innerHeight : 1
        last = { element, at: Math.min(1, Math.max(0, (rect.top + rect.height / 2) / height)) }
        return true
      }
      if (last?.element !== element) last = null
      return false
    },
  }

  const on = (type: string, handle: (event: Event, touched: Element) => void): void =>
    window.addEventListener(
      type,
      (event) => {
        try {
          const touched = event.composedPath()[0]
          if (event.isTrusted && touched instanceof Element) handle(event, touched)
        } catch {
          // Never the page's problem: the step is recorded without the mark.
        }
      },
      { capture: true, passive: false },
    )

  on("wheel", (_event, touched) => h.remember(touched))
  on("touchmove", (_event, touched) => h.remember(touched))
  on("pointerdown", (event, touched) => {
    const { clientX, clientY } = event as PointerEvent
    const rect = touched.getBoundingClientRect()
    const onBar =
      touched === document.documentElement
        ? clientX >= touched.clientWidth || clientY >= touched.clientHeight
        : clientX >= rect.left + touched.clientLeft + touched.clientWidth ||
          clientY >= rect.top + touched.clientTop + touched.clientHeight
    if (onBar && (touched === document.documentElement || h.boxes(touched)[0] === touched)) h.remember(touched)
    else h.acts(touched)
  })
  on("keydown", (event, touched) => {
    const { key: pressed } = event as KeyboardEvent
    if (!h.scrolls(pressed, touched)) {
      pressAt = h.acts(touched) ? (last?.at ?? null) : null
      return
    }
    // This key may itself be recorded: it must not carry the mark of another element.
    pressAt = null
    if (last?.element !== h.control(touched)) last = null
    h.remember(touched)
  })

  const NAME = "__pw_recorderRecordAction"
  const TARGET = Symbol.for("apiweave.recording.actionTarget")

  const decorate = (action: unknown): Record<string, unknown> => {
    const name = typeof action === "object" && action !== null ? (action as { readonly name?: unknown }).name : undefined
    if (name === "press") {
      const mark = pressAt
      pressAt = null
      last = null
      return mark === null ? {} : { scrollTo: mark }
    }
    return last === null ? {} : { scrollTo: last.at }
  }

  const track = (call: unknown): unknown => {
    try {
      const done: Promise<void> = Promise.resolve(call).then(
        () => void registering.delete(done),
        () => void registering.delete(done),
      )
      registering.add(done)
    } catch {
      // A page that broke Promise costs the wait, never the action.
    }
    return call
  }

  const wrap =
    (original: (...args: unknown[]) => unknown) =>
    (action: unknown, ...rest: unknown[]): unknown => {
      if (typeof action !== "object" || action === null) return original.call(globalThis, action, ...rest)
      // The chooser's function (target_identity.ts) is read-only, and what the page itself put in these fields is dropped.
      let next: Record<string, unknown> = { ...action, scrollTo: undefined, target: undefined, hint: undefined, place: undefined, around: undefined, field: undefined, completesClick: undefined }
      const target = (globalThis as unknown as Record<symbol, ((action: unknown) => Record<string, unknown>) | undefined>)[TARGET]
      for (const add of [decorate, target]) {
        try {
          next = { ...next, ...add?.(action) }
        } catch {
          // One observer's failure must not cost the other's fields.
        }
      }
      return track(original.call(globalThis, next, ...rest))
    }
  const scope = globalThis as unknown as Record<string, unknown>
  const adopt = (value: unknown): unknown =>
    typeof value === "function" ? wrap(value as (...args: unknown[]) => unknown) : value
  let current = adopt(scope[NAME])
  Object.defineProperty(globalThis, NAME, {
    configurable: true,
    enumerable: true,
    get: () => current,
    set: (value: unknown) => {
      current = adopt(value)
    },
  })
}

/** Install the scroll observer in every new document and frame, and seed an already-open page's frames. */
export async function installScrollObserver(context: BrowserContext, openPage?: Page): Promise<void> {
  await installInFrames(context, installScrollObserverInPage, OBSERVER_KEY, openPage)
}

/**
 * Wait until Playwright has registered every action the open pages have
 * reported. For an action in a frame it first asks the page how to find that
 * frame, so the action can still be on its way after the page handled the
 * input. False when a page did not answer within `budgetMs`; a frame that went
 * away has nothing left to report.
 */
export async function recorderCallsRegistered(context: BrowserContext, budgetMs: number): Promise<boolean> {
  const frames = context.pages().flatMap((page) => page.frames())
  const answers = frames.map((frame) =>
    frame
      .evaluate(async (key) => {
        const registered = (globalThis as unknown as Record<symbol, (() => Promise<unknown>) | undefined>)[Symbol.for(key)]
        await registered?.()
      }, OBSERVER_KEY)
      .catch(() => undefined),
  )
  return within(
    Promise.all(answers).then(() => true),
    budgetMs,
    false,
  )
}
