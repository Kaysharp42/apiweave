import type { ElementHandle, Locator } from "playwright-core"
import type { BrowserLocator } from "@shared/types/BrowserLocator"
import { within } from "./capture"

/** The longest the page may take to draw the frame after the scroll. */
const FRAME_WAIT_MS = 250
const TIMED_OUT = Symbol("timedOut")

/** Why the step must not act after the scroll. */
export class ScrollChangedError extends Error {}

interface ScrollResult {
  readonly moved: boolean
  readonly text: string
}

/** Whether the locator counts elements (`nth` anywhere, including raw selectors, frames and `within`). */
export function locatorCounts(locator: BrowserLocator): boolean {
  const counts = (selector: string): boolean => /(?:^|>>\s*)nth=|:nth-/.test(selector)
  return (
    locator.nth !== undefined ||
    ("value" in locator && (locator.kind === "css" || locator.kind === "selector") && counts(locator.value)) ||
    (locator.frame !== undefined && counts(locator.frame)) ||
    (locator.within !== undefined && locatorCounts(locator.within))
  )
}

/** In the page: scroll the boxes that hide `node`, or else its nearest box, so its middle is `at` of the way down the window. */
function scrollInPage(node: Node, at: number): ScrollResult {
  const element = node as Element
  const text = (element.textContent ?? "").trim().slice(0, 500)
  if (element.getClientRects().length === 0) return { moved: false, text }
  const root = document.scrollingElement
  const h = {
    parent(child: Element): Element | null {
      return child.assignedSlot ?? child.parentElement ?? ((child.getRootNode() as Partial<ShadowRoot>).host ?? null)
    },
    boxes(): Element[] {
      const found: Element[] = []
      let fixed = false
      for (let box: Element | null = element; box !== null && !fixed; box = h.parent(box)) {
        if (box !== root && box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY)) {
          found.push(box)
        }
        fixed = getComputedStyle(box).position === "fixed"
      }
      if (!fixed && root !== null) found.push(root)
      return found
    },
    edges(box: Element): readonly [number, number] {
      if (box === root) return [0, innerHeight]
      const top = box.getBoundingClientRect().top + box.clientTop
      return [top, top + box.clientHeight]
    },
    middle(): number {
      const rect = element.getBoundingClientRect()
      return rect.top + rect.height / 2
    },
    hidden(box: Element): boolean {
      const rect = element.getBoundingClientRect()
      const [top, bottom] = h.edges(box)
      return Math.min(rect.bottom, bottom) - Math.max(rect.top, top) < Math.min(rect.height, bottom - top) - 0.01
    },
    /** Scroll `box` so the element's middle lands at `at`, ignoring a difference under `slack`; true when the box moved. */
    place(box: Element, slack: number): boolean {
      const [top, bottom] = h.edges(box)
      const half = Math.min(element.getBoundingClientRect().height, bottom - top) / 2
      const want = Math.min(Math.max(at * innerHeight, top + half), bottom - half)
      const was = box.scrollTop
      if (Math.abs(h.middle() - want) >= slack) box.scrollTo({ top: was + h.middle() - want, left: box.scrollLeft, behavior: "instant" })
      return box.scrollTop !== was
    },
  }
  const boxes = h.boxes()
  let moved = false
  if (!boxes.some((box) => h.hidden(box)) && boxes[0] !== undefined) {
    moved = h.place(boxes[0], innerHeight * 0.005 + 1) || moved
  }
  for (const box of boxes) if (h.hidden(box)) moved = h.place(box, 1) || moved
  return { moved, text }
}

/** Race a page call against a Node timer, so no page call can outlive the step. */
async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), Math.max(1, ms))
  })
  try {
    return await Promise.race([work, timeout])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Scroll a marked step's element to where the user had it, and let the page
 * handle that before the step acts. Returns the element, held, so a secret can
 * be typed into exactly what was checked. `byPosition` says the locator counts
 * elements: then it must still find the same element with the same text.
 */
export async function scrollFirst(locator: Locator, at: number, byPosition: boolean, deadline: number): Promise<ElementHandle | null> {
  const remaining = (): number => Math.max(1, deadline - Date.now())
  const held = await locator.elementHandle({ timeout: remaining() })
  let after: ElementHandle | null = null
  try {
    const first = await withTimeout(held.evaluate(scrollInPage, at), remaining())
    if (first === TIMED_OUT) throw new ScrollChangedError("the page did not answer while it was scrolled")
    if (!first.moved) return null
    // Wait one frame, at most 250 ms or half of what is left, timed in Node.
    await within(
      held.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => done()))),
      Math.min(FRAME_WAIT_MS, remaining() / 2),
      undefined,
    )
    try {
      after = await locator.elementHandle({ timeout: remaining() })
    } catch (error) {
      if (error instanceof Error && error.name === "TimeoutError") {
        throw new ScrollChangedError("after scrolling to it, it was gone or the page did not answer")
      }
      throw error
    }
    const answer = await withTimeout(
      held.evaluate(
        (node, [other, text]) => ({
          same: node === other && (node.textContent ?? "").trim().slice(0, 500) === text,
        }),
        [after, first.text] as const,
      ),
      remaining(),
    )
    if (answer === TIMED_OUT) throw new ScrollChangedError("the page did not answer while it was scrolled")
    if (byPosition && !answer.same) throw new ScrollChangedError("scrolling to it changed the page, so it may now be another element")
    const result = after
    after = null
    return result
  } catch (error) {
    // A step's own reasons stay as they are; anything else means the held element's page or frame went away.
    if (error instanceof ScrollChangedError || (error instanceof Error && /strict mode violation|has been closed|Target closed/i.test(error.message))) {
      throw error
    }
    throw new ScrollChangedError("the page or frame it was in left while it was scrolled")
  } finally {
    if (after !== null) await within(after.dispose(), remaining(), undefined)
    await within(held.dispose(), remaining(), undefined)
  }
}
