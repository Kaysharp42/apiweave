import type { Page } from "playwright-core"
import { encodeFootage } from "@shared/browser/footage_file"
import type { BrowserFootage } from "@shared/types/BrowserFootage"
import { secretFieldCount, showsSensitive, within } from "./capture"
import { serverHalf } from "./page_tracker"
import { PAGE_VIEWPORT } from "./session"

/** About twelve pictures a second, set here: Playwright's own `fps` does not slow what it hands to `onFrame`. */
const FRAME_GAP_MS = 80
/** A longer step keeps every other picture instead of more of them. */
const MAX_FRAMES = 60
const JPEG_QUALITY = 60
const CHECK_MS = 4_000

type Frame = BrowserFootage["frames"][number]
type Point = BrowserFootage["points"][number]

/** The server half of a page, as far as watching where it is clicked goes. */
interface ServerPage {
  readonly instrumentation: {
    addListener(listener: object, context: unknown): void
    removeListener(listener: object): void
  }
}
type Place = { readonly x: number; readonly y: number }
type Box = Place & { readonly width: number; readonly height: number }

const recorders = new WeakMap<Page, Promise<FootageRecorder | null>>()

/** The page's recorder, started by its first step; null when the browser cannot be recorded. */
export function footageRecorder(page: Page): Promise<FootageRecorder | null> {
  let recorder = recorders.get(page)
  if (recorder === undefined) {
    recorder = FootageRecorder.start(page).catch(() => null)
    recorders.set(page, recorder)
  }
  return recorder
}

/**
 * Pictures of the page during each step, for the run's video. A picture cannot
 * be masked once taken, and these are not painted over as they are taken, as a
 * screenshot is. So a step's are kept only when it typed no secret and none was
 * on the page before it or after it. One that came and went in between is kept.
 *
 * Nothing here fails or delays a step beyond its two bounded checks.
 */
export class FootageRecorder {
  private frames: Frame[] = []
  private points: Point[] = []
  /** Where the pointer rests between steps: a real one stays where it last clicked. */
  private place: Place | null = null
  private start: Place | null = null
  private gapMs = FRAME_GAP_MS
  /** The last step's screenshot, which is painted over where it must be: the next step's first picture. */
  private before: Uint8Array | undefined
  private startedAt: number | null = null
  /** A picture painted before this is the last step's: one can arrive hundreds of milliseconds late. */
  private ownFrom = 0
  /** Whether the page showed a secret before the step; null when it could not be told. */
  private shownBefore: boolean | null = null
  private secretFields = 0
  /** The confirmations the browser is still waiting for. Calling one sends it now. */
  private readonly held = new Set<() => void>()
  private nextConfirmation = 0
  /** A confirmation of this step was held back, so the browser may have left pictures out. */
  private paced = false

  private constructor(private readonly page: Page) {}

  public static async start(page: Page): Promise<FootageRecorder> {
    const recorder = new FootageRecorder(page)
    const listener = {
      onBeforeInputAction: async (_progress: unknown, _target: unknown, point?: Place, box?: Box): Promise<void> => {
        if (point !== undefined) recorder.pointed(point, box)
        else if (box !== undefined) recorder.pointed({ x: box.x + box.width / 2, y: box.y + box.height / 2 }, box)
      },
    }
    const { instrumentation } = serverHalf<ServerPage>(page)
    instrumentation.addListener(listener, serverHalf(page.context()))
    // The listener list outlives the browser.
    page.once("close", () => instrumentation.removeListener(listener))
    await page.screencast.start({
      size: PAGE_VIEWPORT,
      quality: JPEG_QUALITY,
      onFrame: ({ data, timestamp }) => {
        recorder.painted(data, timestamp)
        return recorder.pace()
      },
    })
    return recorder
  }

  /** A step is about to act. */
  public async begin(sensitiveValues: readonly string[]): Promise<void> {
    // What is held back from before would make the browser leave out this step's first change.
    for (const confirm of [...this.held]) confirm()
    this.nextConfirmation = 0
    this.paced = false
    this.shownBefore = await within(showsSensitive(this.page, sensitiveValues), CHECK_MS, null)
    this.secretFields = secretFieldCount(this.page)
    this.gapMs = FRAME_GAP_MS
    this.points = []
    this.start = this.place
    this.frames = this.before === undefined ? [] : [{ atMs: 0, jpeg: this.before }]
    this.startedAt = Date.now()
  }

  /**
   * The step is over and its page has settled. Why its footage is not kept: it
   * is not safe to, or it has fewer than two pictures. Null when the page could
   * not be checked. Otherwise a function that makes the footage: give it the
   * step's screenshot once that is taken, and call `resume` too.
   */
  public async end(sensitiveValues: readonly string[]): Promise<((screenshot: Uint8Array | undefined) => Uint8Array) | "secret_on_page" | "nothing_moved" | null> {
    const { points, start, startedAt, shownBefore, paced } = this
    const durationMs = startedAt === null ? 0 : Date.now() - startedAt
    this.startedAt = null
    // A page that is gone, as when the browser died, says nothing about what moved.
    if (this.page.isClosed()) return null
    if (shownBefore === true || secretFieldCount(this.page) !== this.secretFields) return "secret_on_page"
    const shownAfter = await within(showsSensitive(this.page, sensitiveValues), CHECK_MS, null)
    if (shownAfter === true) return "secret_on_page"
    if (shownBefore === null || shownAfter === null) return null
    if (this.frames.length === 0 || (this.frames.length === 1 && points.length === 0)) return "nothing_moved"
    return (screenshot) => {
      // The browser makes no picture of a change it left out until the page changes again. The screenshot shows it.
      if (paced && screenshot !== undefined) this.add(durationMs, screenshot)
      return encodeFootage({ durationMs, frames: this.frames, start, points })
    }
  }

  /** The step's screenshot is taken, or could not be: what the page paints from now on belongs to the next step. */
  public resume(screenshot: Uint8Array | undefined): void {
    this.before = screenshot
    this.ownFrom = Date.now()
  }

  private painted(jpeg: Buffer, paintedAt: number): void {
    if (this.startedAt === null || paintedAt < this.ownFrom) return
    // Firefox sends a still page again and again, and stamps a picture a little ahead of the clock.
    const last = this.frames.at(-1)
    if (last !== undefined && jpeg.equals(last.jpeg)) return
    this.add(Math.max(0, Math.round(Math.min(paintedAt, Date.now()) - this.startedAt)), jpeg)
  }

  private add(atMs: number, jpeg: Uint8Array): void {
    const before = this.frames.at(-2)
    // Too soon after the last kept one: stand in for the newest, so the final state is never lost.
    if (before !== undefined && atMs - before.atMs < this.gapMs) this.frames.pop()
    this.frames.push({ atMs, jpeg })
    if (this.frames.length <= MAX_FRAMES) return
    this.frames = this.frames.filter((_, index) => index % 2 === 0)
    this.gapMs *= 2
  }

  /**
   * Resolves when the picture just taken may be confirmed, about twelve times a
   * second. A browser makes the next one only then, and making pictures that are
   * thrown away is most of what recording costs.
   */
  private pace(): Promise<void> | undefined {
    const now = Date.now()
    this.nextConfirmation = Math.max(now, this.nextConfirmation + FRAME_GAP_MS)
    if (this.nextConfirmation === now) return undefined
    this.paced = true
    return new Promise((resolve) => {
      const confirm = (): void => {
        clearTimeout(timer)
        this.held.delete(confirm)
        resolve()
      }
      const timer = setTimeout(confirm, this.nextConfirmation - now)
      this.held.add(confirm)
    })
  }

  private pointed({ x, y }: Place, box: Box | undefined): void {
    if (this.startedAt === null) return
    const { width, height } = PAGE_VIEWPORT
    const place = { x: x / width, y: y / height }
    const last = this.points.at(-1)
    // One click is announced more than once.
    if (last !== undefined && last.x === place.x && last.y === place.y) return
    this.place = place
    this.points.push({
      atMs: Date.now() - this.startedAt,
      ...place,
      ...(box === undefined ? {} : { box: { x: box.x / width, y: box.y / height, width: box.width / width, height: box.height / height } }),
    })
  }
}
