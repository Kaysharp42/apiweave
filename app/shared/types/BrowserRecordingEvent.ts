import type { BrowserLocator } from "./BrowserLocator"
import type { BrowserRecordingStatus } from "./BrowserRecordingStatus"
import type { RecordedBrowserStep } from "./RecordedBrowserStep"

/** What main tells the renderer while a recording runs, on a privileged channel. */
export type BrowserRecordingEvent = {
  /** The recording and workflow every event belongs to. */
  readonly recordingId: string
  readonly workflowId: string
} & (
  /**
   * A recording is under way, with its stop installed: the first event of an
   * ordinary start, re-record or record-after, before any held step, warning
   * or end it reported while opening.
   */
  | { readonly kind: "started"; readonly status: BrowserRecordingStatus }
  | { readonly kind: "step"; readonly seq: number; readonly step: RecordedBrowserStep }
  | { readonly kind: "warning"; readonly message: string }
  /** A re-pick replayed the steps before its step: the page is now the user's. */
  | { readonly kind: "replayed" }
  /**
   * A re-pick's element, for its step. An event rather than the answer to the
   * request, so a canvas that was closed or reloaded meanwhile still gets it.
   * Sent once, just before `ended`.
   */
  | {
      readonly kind: "picked"
      readonly nodeId: string
      readonly locator: BrowserLocator
    }
  /** Stopped from the app, or the user closed the browser. The last event of a recording. */
  | { readonly kind: "ended"; readonly lastSeq: number }
)
