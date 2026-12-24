/** Moving pictures of the page during one browser step. Times are milliseconds from the step's start. */
export type BrowserFootage = {
  readonly durationMs: number
  /** The page's picture from each moment on; one stands until the next. */
  readonly frames: readonly { readonly atMs: number; readonly jpeg: Uint8Array }[]
  /** Where the step pointed, as shares of the page's width and height. */
  readonly points: readonly { readonly atMs: number; readonly x: number; readonly y: number }[]
}
