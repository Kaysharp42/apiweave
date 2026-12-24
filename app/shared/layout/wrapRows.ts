import type { Strip, StripItem } from "./strip"

export const ROW_GAP = 84
/** Between one part of the workflow, or one long branch, and the next. */
const STRIP_GAP = 144
/** How much larger a layout has to show for each line too many its row breaks cut, or step left alone on a last row. */
const BAD_BREAK = 0.2

/** A row is never narrower than this, so a short chain stays on one line. */
const MIN_ROW_WIDTH = 2200
const WIDTHS_TRIED = 60

/** The canvas a layout is made for, in screen pixels: what a 1600px wide window leaves free. */
const VIEW = { width: 1248, height: 702 }
/** Further out than this, step names no longer read (`READABLE_NAME_PX`). */
const READABLE_ZOOM = 0.25
/** How close a run is followed when the whole workflow cannot be read (`COMFORT_ZOOM`). */
const FOLLOW_ZOOM = 11 / 32
/** The longest row of a workflow too big to read at once. */
export const ROW_LIMIT = VIEW.width / FOLLOW_ZOOM

interface Wrapped {
  readonly positions: Map<string, { x: number; y: number }>
  readonly width: number
  readonly height: number
  /** Lines beyond one that row breaks cut, and last rows of a single step. */
  readonly badBreaks: number
}

/**
 * What the row of ranks `start` to `end - 1` adds to `before`, or undefined when
 * it is too long for one. The last row may stop short.
 */
function rowCost({ ranks, crossing }: Strip, start: number, end: number, width: number, before: number): number | undefined {
  const length = ranks[end - 1]!.to - ranks[start]!.from
  // A single rank wider than the row still gets a row of its own. The half
  // pixel forgives the rounding in the widths tried.
  if (length > width + 0.5 && start < end - 1) return undefined
  const last = end === ranks.length
  const slack = last ? 0 : ((width - length) / width) ** 2
  const cut = last ? 0 : 0.5 * Math.max(0, crossing[end - 1]! - 1)
  return before + slack + cut + 0.02
}

/**
 * Break a strip the way a text editor breaks a paragraph: even rows, cut where
 * one step is led to. Returns each row as its first and last rank.
 */
function breakLines(strip: Strip, width: number): [number, number][] {
  const count = strip.ranks.length
  const best = new Array<number>(count + 1).fill(Infinity)
  const previous = new Array<number>(count + 1).fill(0)
  best[0] = 0
  for (let end = 1; end <= count; end++) {
    for (let start = end - 1; start >= 0; start--) {
      const cost = rowCost(strip, start, end, width, best[start]!)
      // Starting earlier only makes the row longer.
      if (cost === undefined) break
      if (cost < best[end]!) {
        best[end] = cost
        previous[end] = start
      }
    }
  }
  const lines: [number, number][] = []
  for (let end = count; end > 0; end = previous[end]!) lines.unshift([previous[end]!, end - 1])
  return lines
}

/** Stack every strip's rows under one another, all from the same left edge. */
function setRows(strips: readonly Strip[], width: number): Wrapped {
  const positions = new Map<string, { x: number; y: number }>()
  let top = 0
  let widest = 0
  let badBreaks = 0
  for (const strip of strips) {
    const byRank: StripItem[][] = strip.ranks.map(() => [])
    for (const item of strip.items) byRank[item.rank]!.push(item)
    const lines = breakLines(strip, width)
    if (lines.length > 1 && byRank.slice(lines.at(-1)![0]).flat().length === 1) badBreaks++
    for (const [, last] of lines.slice(0, -1)) badBreaks += Math.max(0, strip.crossing[last]! - 1)
    for (const [first, last] of lines) {
      const own = byRank.slice(first, last + 1).flat()
      const ceiling = Math.min(...own.map((i) => i.y))
      const left = strip.ranks[first]!.from
      let height = 0
      for (const item of own) {
        positions.set(item.id, { x: item.x - left, y: item.y - ceiling + top })
        widest = Math.max(widest, item.x - left + item.width)
        height = Math.max(height, item.y - ceiling + item.height)
      }
      top += height + ROW_GAP
    }
    top += STRIP_GAP - ROW_GAP
  }
  return { positions, width: widest, height: top - STRIP_GAP, badBreaks }
}

/** The wrap that shows the whole result largest in {@link VIEW}, with no row longer than `longest`. */
function bestWrap(strips: readonly Strip[], longest: number): Wrapped & { readonly zoom: number } {
  const floor = Math.min(MIN_ROW_WIDTH, longest)
  let best = { ...setRows(strips, floor), zoom: 0, score: 0 }
  for (let k = 0; k <= WIDTHS_TRIED; k++) {
    const made = setRows(strips, floor * (longest / floor) ** (k / WIDTHS_TRIED))
    const zoom = Math.min(VIEW.width / made.width, VIEW.height / made.height)
    const score = zoom / (1 + BAD_BREAK * made.badBreaks)
    // A wider row has to earn it: a hair's gain keeps the narrower one.
    if (score > best.score * 1.001) best = { ...made, zoom, score }
  }
  return best
}

/**
 * Wrap the strips at whichever row width shows the whole result largest. When
 * even that is too small to read, a run is followed from closer up instead, and
 * rows no longer than that view let it move straight down rather than along
 * every row and back.
 */
export function wrapRows(strips: readonly Strip[]): Map<string, { x: number; y: number }> {
  const total = Math.max(0, ...strips.map((s) => s.ranks.at(-1)!.to - s.ranks[0]!.from))
  const whole = bestWrap(strips, total)
  if (whole.zoom >= READABLE_ZOOM) return whole.positions
  return bestWrap(strips, Math.min(total, ROW_LIMIT)).positions
}
