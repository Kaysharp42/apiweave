import type { BrowserContext, ElementHandle, Page } from "playwright-core"
import type { BrowserNodeData } from "@shared/types/BrowserNodeData"
import { within } from "./capture"

/** Why a canvas could not be measured or its stored point could not be trusted. */
type UnmeasuredReason = "size-unread" | "transformed" | "zoomed" | "not-canvas"

/** A canvas measurement: its client size in CSS pixels, or why it was refused. */
type CanvasMeasurement = { readonly width: number; readonly height: number } | { readonly reason: UnmeasuredReason }

/** A click position as the browser step stores it. */
type ClickPosition = NonNullable<Extract<BrowserNodeData, { action: "click" }>["position"]>

/** What the page observer keeps for the latest mousedown on each canvas. */
interface ObservedPoint {
  readonly x: number
  readonly y: number
  readonly size: CanvasMeasurement
  readonly at: number
}

/** A validated reading returned by the page: either a measured size or a known refusal reason. */
type StoredReading =
  | { readonly x: number; readonly y: number; readonly at: number; readonly width: number; readonly height: number }
  | { readonly x: number; readonly y: number; readonly at: number; readonly reason: UnmeasuredReason }

/** Requests sent to the shared, self-contained page function. */
type CanvasPageRequest =
  | { readonly op: "install"; readonly key: string }
  | { readonly op: "measure" }
  | { readonly op: "read"; readonly key: string; readonly ref: string | null }

/** How long one at-receipt read may take inside the page. */
const OBSERVE_TIMEOUT_MS = 1_000
/** The bound on one at-receipt read, including starting the evaluate. */
const OBSERVE_BUDGET_MS = 1_500
/** How long seeding the frames of an already-open page may take. */
const SEED_BUDGET_MS = 1_000
/** How old a mousedown observation may be when its recorder action arrives. */
const MAX_AGE_MS = 3_000
/** How far the recorder's reported point may differ from the observed mousedown offset. */
const OFFSET_TOLERANCE = 0.5

/**
 * In the page, install the observer for `key` and serve its measurement and
 * read requests. One function serves addInitScript and every evaluate so the
 * measurement rules exist once; it is self-contained and its helpers are
 * object methods so a bundler name helper never has to exist in the page.
 *
 * The observer listens once, in the capture phase on window, for a trusted
 * mousedown whose composed path starts at a canvas. It measures the canvas
 * before any page handler can resize it and keeps the latest point, size and
 * time in a private WeakMap per canvas. A non-enumerable Symbol-keyed getter
 * is the only way to read that WeakMap, and it returns only the latest record.
 * Page values are never read and nothing is posted to the page.
 */
function canvasPositionInPage(target: unknown, request?: unknown): unknown {
  const maxAncestors = 256
  const originTolerance = 0.01

  const tools = {
    isSet(value: string): boolean {
      const trimmed = value.trim()
      return trimmed !== "" && trimmed !== "none"
    },

    refusalForStyle(style: CSSStyleDeclaration): UnmeasuredReason | null {
      if (
        tools.isSet(style.getPropertyValue("transform")) ||
        tools.isSet(style.getPropertyValue("rotate")) ||
        tools.isSet(style.getPropertyValue("scale")) ||
        tools.isSet(style.getPropertyValue("translate"))
      ) {
        return "transformed"
      }
      const zoom = style.getPropertyValue("zoom").trim()
      if (zoom !== "" && zoom !== "normal") {
        const value = zoom.endsWith("%") ? Number.parseFloat(zoom) / 100 : Number.parseFloat(zoom)
        if (!Number.isFinite(value) || Math.abs(value - 1) > 0.0001) return "zoomed"
      }
      return null
    },

    renderedParent(node: Element): Element | null {
      const slot: Element | null = (node as Element & { readonly assignedSlot?: Element | null }).assignedSlot ?? null
      if (slot !== null) return slot
      const parent = node.parentElement
      if (parent !== null) return parent
      const root = node.getRootNode()
      const host = (root as { readonly host?: unknown }).host
      if (root.nodeType !== 11 || typeof host !== "object" || host === null || (host as Node).nodeType !== 1) {
        return null
      }
      return host as Element
    },

    ancestorOrRefusal(node: Element, view: Window): { readonly ancestor: Element | null; readonly refusal: UnmeasuredReason | null } {
      const parent = tools.renderedParent(node)
      if (parent !== null) return { ancestor: parent, refusal: null }
      if (view === view.top) return { ancestor: null, refusal: null }
      let frameElement: unknown = null
      try {
        frameElement = view.frameElement
      } catch {
        return { ancestor: null, refusal: "transformed" }
      }
      if (frameElement === null || typeof frameElement !== "object" || (frameElement as Node).nodeType !== 1) {
        return { ancestor: null, refusal: "transformed" }
      }
      return { ancestor: frameElement as Element, refusal: null }
    },

    ancestorsTrusted(canvas: HTMLCanvasElement): UnmeasuredReason | null {
      // Walk the flat tree: a slotted node's rendered parent is its slot, and a
      // shadow root's rendered parent is its host. Frames continue into the
      // same-origin embedding element when possible; an unverifiable outer
      // frame refuses the measurement.
      let node: Element | null = canvas
      let visited = 0
      while (node !== null) {
        visited++
        if (visited > maxAncestors) return "transformed"
        const view = node.ownerDocument?.defaultView ?? null
        if (view === null) return "size-unread"
        const refusal = tools.refusalForStyle(view.getComputedStyle(node))
        if (refusal !== null) return refusal
        const step = tools.ancestorOrRefusal(node, view)
        if (step.refusal !== null) return step.refusal
        node = step.ancestor
      }
      return null
    },

    measureBox(canvas: HTMLCanvasElement): CanvasMeasurement {
      const width = canvas.clientWidth
      const height = canvas.clientHeight
      if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) {
        return { reason: "size-unread" }
      }
      const rect = canvas.getBoundingClientRect()
      if (
        !Number.isFinite(rect.left) ||
        !Number.isFinite(rect.top) ||
        !Number.isFinite(rect.width) ||
        !Number.isFinite(rect.height) ||
        rect.width <= 0 ||
        rect.height <= 0
      ) {
        return { reason: "size-unread" }
      }
      // Firefox reports and replays an offset one pixel off when the canvas's
      // padding-box origin is fractional; refuse it the same way on both engines.
      const originX = rect.left + canvas.clientLeft
      const originY = rect.top + canvas.clientTop
      if (!Number.isFinite(originX) || !Number.isFinite(originY)) return { reason: "size-unread" }
      if (
        Math.abs(originX - Math.round(originX)) > originTolerance ||
        Math.abs(originY - Math.round(originY)) > originTolerance
      ) {
        return { reason: "size-unread" }
      }
      return { width, height }
    },

    measure(element: Element): CanvasMeasurement {
      if (!(element instanceof HTMLCanvasElement)) return { reason: "not-canvas" }
      const canvas = element
      if (!canvas.isConnected || canvas.ownerDocument === null || canvas.ownerDocument.defaultView === null) {
        return { reason: "size-unread" }
      }
      const refusal = tools.ancestorsTrusted(canvas)
      if (refusal !== null) return { reason: refusal }
      return tools.measureBox(canvas)
    },

    isInstalled(key: string): boolean {
      return Object.getOwnPropertyDescriptor(globalThis, Symbol.for(key)) !== undefined
    },

    install(key: string): void {
      if (tools.isInstalled(key)) return
      const symbol = Symbol.for(key)
      const records = new WeakMap<Element, ObservedPoint>()
      const store = {
        lookup(element: Element): unknown {
          const record = records.get(element)
          if (record === undefined) return null
          const size = record.size
          if ("width" in size) {
            return { x: record.x, y: record.y, width: size.width, height: size.height, at: record.at }
          }
          return { x: record.x, y: record.y, reason: size.reason, at: record.at }
        },
      }
      const handlers = {
        down(event: Event): void {
          if (!(event instanceof MouseEvent) || !event.isTrusted) return
          if (event.button !== 0 && event.button !== 1 && event.button !== 2) return
          const path = event.composedPath()
          const target = path[0]
          if (!(target instanceof HTMLCanvasElement)) return
          records.set(target, { x: event.offsetX, y: event.offsetY, size: tools.measure(target), at: Date.now() })
        },
      }
      Object.defineProperty(globalThis, symbol, {
        get() {
          return store.lookup
        },
        enumerable: false,
        configurable: false,
      })
      window.addEventListener("mousedown", handlers.down, true)
    },

    read(element: Element, key: string, ref: string | null): unknown {
      try {
        if (ref !== null) {
          const actual = (element as unknown as { readonly _ariaRef?: { readonly ref?: unknown } })._ariaRef?.ref
          if (typeof actual !== "string" || actual !== ref) return null
        }
        const lookup = (globalThis as unknown as Record<PropertyKey, unknown>)[Symbol.for(key)]
        if (typeof lookup !== "function") return null
        return (lookup as (node: Element) => unknown)(element)
      } catch {
        return null
      }
    },
  }

  if (request === undefined) {
    if (typeof target === "object" && target !== null && (target as { readonly op?: unknown }).op === "install") {
      const key = (target as { readonly key?: unknown }).key
      if (typeof key === "string") tools.install(key)
    }
    return undefined
  }
  if (typeof target !== "object" || target === null || (target as Node).nodeType !== 1) return { reason: "size-unread" }
  const element = target as Element
  const op = (request as { readonly op?: unknown }).op
  if (op === "measure") return tools.measure(element)
  if (op === "read") {
    const key = (request as { readonly key?: unknown }).key
    const ref = (request as { readonly ref?: unknown }).ref
    if (typeof key === "string" && (typeof ref === "string" || ref === null)) return tools.read(element, key, ref)
  }
  return { reason: "size-unread" }
}

type ElementPageFunction = (element: SVGElement | HTMLElement, request: CanvasPageRequest) => unknown
type FramePageFunction = (request: { readonly op: "install"; readonly key: string }) => void

function isUnmeasuredReason(value: unknown): value is UnmeasuredReason {
  return value === "size-unread" || value === "transformed" || value === "zoomed" || value === "not-canvas"
}

function asSize(value: Readonly<Record<string, unknown>>): { readonly width: number; readonly height: number } | null {
  const width = value["width"]
  const height = value["height"]
  if (typeof width !== "number" || typeof height !== "number") return null
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) return null
  return { width, height }
}

function asMeasurement(raw: unknown): CanvasMeasurement | null {
  if (typeof raw !== "object" || raw === null) return null
  const value = raw as Record<string, unknown>
  const reason = value["reason"]
  if (typeof reason === "string") return isUnmeasuredReason(reason) ? { reason } : null
  return asSize(value)
}

function asReading(raw: unknown): StoredReading | null {
  if (typeof raw !== "object" || raw === null) return null
  const value = raw as Record<string, unknown>
  const x = value["x"]
  const y = value["y"]
  const at = value["at"]
  if (
    typeof x !== "number" ||
    !Number.isFinite(x) ||
    typeof y !== "number" ||
    !Number.isFinite(y) ||
    typeof at !== "number" ||
    !Number.isFinite(at)
  ) {
    return null
  }
  const reason = value["reason"]
  if (typeof reason === "string") return isUnmeasuredReason(reason) ? { x, y, at, reason } : null
  const size = asSize(value)
  if (size === null) return null
  return { x, y, at, ...size }
}

function unmeasured(point: { readonly x: number; readonly y: number } | null, reason: UnmeasuredReason): ClickPosition {
  return {
    status: "unmeasured",
    x: point !== null && Number.isFinite(point.x) ? point.x : 0,
    y: point !== null && Number.isFinite(point.y) ? point.y : 0,
    reason,
  }
}

/**
 * Install the canvas position observer in every document and frame of
 * `context`. On an already-open page seed its existing frames too, so an
 * iframe that existed before recording began is still observed; a frame that
 * cannot be seeded stays unobserved and reads fail closed.
 */
export async function installCanvasObserver(context: BrowserContext, key: string, openPage?: Page): Promise<void> {
  const request: { readonly op: "install"; readonly key: string } = { op: "install", key }
  await context.addInitScript(canvasPositionInPage as unknown as FramePageFunction, request)
  if (openPage === undefined) return
  await Promise.all(
    openPage
      .frames()
      .map((frame) =>
        within(frame.evaluate(canvasPositionInPage as unknown as FramePageFunction, request), SEED_BUDGET_MS, undefined),
      ),
  )
}

/**
 * Measure one canvas element: its client width and height in CSS pixels, or
 * why it cannot be trusted. Any transform (including the individual rotate,
 * scale and translate properties), CSS zoom, a transformed ancestor across
 * shadow hosts and slots, a fractional layout origin, or an outer frame whose
 * ancestors cannot be verified refuses the size rather than guessing.
 */
export async function measureCanvas(
  element: ElementHandle<SVGElement | HTMLElement>,
  timeout: number,
): Promise<CanvasMeasurement> {
  const request: CanvasPageRequest = { op: "measure" }
  const answer = element.evaluate(canvasPositionInPage as unknown as ElementPageFunction, request)
  const raw = await within(answer, timeout, null)
  return asMeasurement(raw) ?? { reason: "size-unread" }
}

/**
 * What the latest mousedown observed on the canvas behind `selector` recorded,
 * read strictly at the recorder action's receipt. Missing, stale, ref-mismatched
 * or offset-mismatched records fail closed as an unmeasured `size-unread`
 * position; a measurement made at mousedown and refused keeps its reason. No
 * live DOM measurement is used as a fallback, and only known fields are built.
 */
export async function recordedCanvasPosition(
  page: Page,
  selector: string,
  point: { readonly x: number; readonly y: number },
  key: string,
  ref: string | undefined,
): Promise<ClickPosition> {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return unmeasured(null, "size-unread")
  const safePoint = { x: point.x, y: point.y }
  const request: CanvasPageRequest = { op: "read", key, ref: ref ?? null }
  const answer = page.locator(selector).evaluate(
    canvasPositionInPage as unknown as ElementPageFunction,
    request,
    { timeout: OBSERVE_TIMEOUT_MS },
  )
  const raw = await within(answer, OBSERVE_BUDGET_MS, null)
  const reading = asReading(raw)
  if (reading === null) return unmeasured(safePoint, "size-unread")
  const age = Date.now() - reading.at
  if (!Number.isFinite(age) || age < 0 || age > MAX_AGE_MS) return unmeasured(safePoint, "size-unread")
  if (
    Math.abs(reading.x - safePoint.x) > OFFSET_TOLERANCE ||
    Math.abs(reading.y - safePoint.y) > OFFSET_TOLERANCE
  ) {
    return unmeasured(safePoint, "size-unread")
  }
  if ("reason" in reading) return unmeasured(safePoint, reading.reason)
  if (!(reading.x >= 0 && reading.y >= 0 && reading.x < reading.width && reading.y < reading.height)) {
    return unmeasured(safePoint, "size-unread")
  }
  return { status: "measured", x: reading.x, y: reading.y, width: reading.width, height: reading.height }
}
