/** Moving pictures of the page during one browser step. Times are milliseconds from the step's start. Places are shares of the page's width and height. */
export type BrowserFootage = {
  readonly durationMs: number
  /** The page's picture from each moment on; one stands until the next. */
  readonly frames: readonly { readonly atMs: number; readonly jpeg: Uint8Array }[]
  /** Where the pointer was left by the steps before this one; null when none of them pointed anywhere. */
  readonly start: { readonly x: number; readonly y: number } | null
  /** Where the step pointed, and the element it pointed at when the browser said which. */
  readonly points: readonly {
    readonly atMs: number
    readonly x: number
    readonly y: number
    readonly box?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
  }[]
}
