/** A recorder's acknowledgement that every step up to `seq` is in a saved workflow. */
export interface BrowserRecordingAck {
  readonly recordingId: string
  readonly seq: number
}
