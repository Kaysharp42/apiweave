import type { BrowserFootage } from "../types/BrowserFootage"

/** What a run artifact holding a {@link BrowserFootage} says it is. */
export const FOOTAGE_MIME = "application/x-apiweave-footage"

type Header = {
  readonly durationMs: number
  readonly frames: readonly { readonly atMs: number; readonly size: number }[]
  readonly start: BrowserFootage["start"]
  readonly points: BrowserFootage["points"]
}

/** The header's length in four bytes, the header as JSON, then every JPEG in order. */
export function encodeFootage({ durationMs, frames, start, points }: BrowserFootage): Uint8Array {
  const header = new TextEncoder().encode(
    JSON.stringify({ durationMs, start, points, frames: frames.map(({ atMs, jpeg }) => ({ atMs, size: jpeg.length })) } satisfies Header),
  )
  const file = new Uint8Array(4 + header.length + frames.reduce((sum, { jpeg }) => sum + jpeg.length, 0))
  new DataView(file.buffer).setUint32(0, header.length)
  file.set(header, 4)
  let offset = 4 + header.length
  for (const { jpeg } of frames) {
    file.set(jpeg, offset)
    offset += jpeg.length
  }
  return file
}

export function decodeFootage(file: Uint8Array): BrowserFootage {
  let offset = 4 + new DataView(file.buffer, file.byteOffset).getUint32(0)
  const header = JSON.parse(new TextDecoder().decode(file.subarray(4, offset))) as Header
  const frames = header.frames.map(({ atMs, size }) => {
    const jpeg = file.subarray(offset, offset + size)
    offset += size
    return { atMs, jpeg }
  })
  return { durationMs: header.durationMs, frames, start: header.start, points: header.points }
}
