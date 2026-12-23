import type { BrowserChannel } from "./BrowserChannel"
import type { BrowserReplayRequest } from "./BrowserReplayRequest"
import type { BrowserRecordingAck } from "./BrowserRecordingAck"
import type { BrowserRecordingDiscard } from "./BrowserRecordingDiscard"
import type { BrowserRecordingEvent } from "./BrowserRecordingEvent"
import type { BrowserRecordingRequest } from "./BrowserRecordingRequest"
import type { BrowserRecordingResume } from "./BrowserRecordingResume"
import type { BrowserRecordingStatus } from "./BrowserRecordingStatus"
import type { BrowserSettings } from "./BrowserSettings"
import type { FirefoxInstallStatus } from "./FirefoxInstallStatus"

/**
 * The `window.__APIWEAVE_BROWSER__` contract: Settings > Browser and
 * recording. Off the IPC router, so no local agent can reach it over MCP —
 * which browser a run drives, whether a window appears on the user's screen,
 * and what the user types into one are the user's business.
 */
export interface BrowserBridge {
  readonly getSettings: () => Promise<BrowserSettings>
  readonly setSettings: (settings: BrowserSettings) => Promise<BrowserSettings>
  /** Channels that actually start on this machine, in preference order. `force` skips the short-lived cache. */
  readonly listInstalled: (force?: boolean) => Promise<readonly BrowserChannel[]>
  /** Start downloading Playwright Firefox. A second call while one runs returns the current status. */
  readonly installFirefox: () => Promise<FirefoxInstallStatus>
  /** Stop the download in progress and delete its temporary files. */
  readonly cancelFirefoxInstall: () => Promise<void>
  /** The current install status, so a newly opened or reloaded panel picks it up. */
  readonly firefoxInstallStatus: () => Promise<FirefoxInstallStatus>
  readonly onFirefoxInstallStatus: (callback: (status: FirefoxInstallStatus) => void) => () => void
  /** Open a browser on the start page and record what the user does into steps. One recording at a time. */
  readonly startRecording: (request: BrowserRecordingRequest) => Promise<BrowserRecordingStatus>
  /** Stop the recording; its `ended` event follows. */
  readonly stopRecording: () => Promise<void>
  /** The recording in progress, else the steps still waiting to be saved: a reloaded renderer picks them back up. */
  readonly recordingStatus: () => Promise<BrowserRecordingResume | null>
  /** Confirm that every step up to `seq` is in the recording workflow's saved copy. */
  readonly ackRecording: (ack: BrowserRecordingAck) => Promise<void>
  /** Discard the recording's unsaved steps for a workflow when the user chooses not to keep them. */
  readonly discardRecording: (discard: BrowserRecordingDiscard) => Promise<void>
  /**
   * Replay the workflow up to a browser step in a visible browser, then let the
   * user pick the element that step should act on. The locator arrives as a
   * `picked` event on `onRecording`, not as this answer, so it survives a
   * renderer reload. Rejects with the reason a pick could not be made or kept.
   * Shares the one recording slot.
   */
  readonly repickElement: (request: BrowserReplayRequest) => Promise<void>
  /**
   * Replay the workflow up to a browser step, then record from there: the
   * steps arrive as `onRecording` events. Null when the user stopped the replay.
   */
  readonly rerecordFrom: (request: BrowserReplayRequest) => Promise<BrowserRecordingStatus | null>
  /**
   * Replay the workflow through a step — it runs, nothing after it does — then
   * record from there: the steps arrive as `onRecording` events. Null when the
   * user stopped the replay.
   */
  readonly recordAfter: (request: BrowserReplayRequest) => Promise<BrowserRecordingStatus | null>
  readonly onRecording: (callback: (event: BrowserRecordingEvent) => void) => () => void
}
