import type { Page } from "playwright-core"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { decodeFootage } from "@shared/browser/footage_file"
import { FootageRecorder } from "../browser/footage"

// The page shows no secret, so that only how pictures are taken is at work.
vi.mock("../browser/capture", () => ({
  secretFieldCount: () => 0,
  showsSensitive: async () => false,
  within: <T>(work: Promise<T>) => work,
}))

/** What the browser does with `onFrame`: it takes the next picture only once the last one is confirmed. */
type OnFrame = (frame: { data: Buffer; timestamp: number }) => Promise<void> | undefined

async function recording() {
  let onFrame: OnFrame | undefined
  let closed = false
  const page = {
    _connection: { toImpl: () => ({ instrumentation: { addListener: () => undefined, removeListener: () => undefined } }) },
    context: (): unknown => page,
    once: () => undefined,
    isClosed: () => closed,
    screencast: { start: async (options: { onFrame: OnFrame }) => void (onFrame = options.onFrame) },
  }
  const recorder = await FootageRecorder.start(page as unknown as Page)
  return {
    recorder,
    close: () => void (closed = true),
    /** A picture arrives; says whether it has been confirmed so far. */
    paint: (picture: number): (() => boolean) => {
      const held = onFrame!({ data: Buffer.from([picture]), timestamp: Date.now() })
      let confirmed = held === undefined
      void held?.then(() => (confirmed = true))
      return () => confirmed
    },
  }
}

describe("how fast the pictures of a step are taken", () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it("confirms a picture about twelve times a second, and ends with the screenshot without waiting for one", async () => {
    const { recorder, paint } = await recording()
    await recorder.begin([])
    expect(paint(1)()).toBe(true)
    const second = paint(2)
    await vi.advanceTimersByTimeAsync(79)
    expect(second()).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(second()).toBe(true)

    // The browser may leave out what changes while this one is held, so the step's screenshot closes the footage.
    const third = paint(3)
    const make = await recorder.end([])
    expect(third()).toBe(false)
    const footage = decodeFootage((make as Exclude<typeof make, string | null>)(Buffer.from([9])))
    expect(footage.frames.at(-1)).toEqual({ atMs: footage.durationMs, jpeg: new Uint8Array([9]) })

    // A picture still held when the next step starts would cost that step its first change.
    await recorder.begin([])
    await vi.advanceTimersByTimeAsync(0)
    expect(third()).toBe(true)
  })

  it("adds nothing to a step whose pictures were all confirmed at once", async () => {
    const { recorder, paint } = await recording()
    await recorder.begin([])
    paint(1)
    await vi.advanceTimersByTimeAsync(100)
    paint(2)
    const make = await recorder.end([])
    const { frames } = decodeFootage((make as Exclude<typeof make, string | null>)(Buffer.from([9])))
    expect(frames.map(({ jpeg }) => jpeg[0])).toEqual([1, 2])
  })

  it("does not say that nothing moved on a page that is gone", async () => {
    const { recorder, close } = await recording()
    await recorder.begin([])
    close()
    expect(await recorder.end([])).toBeNull()
  })
})
