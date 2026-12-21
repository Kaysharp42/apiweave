import type { RecordedBrowserStep } from "./RecordedBrowserStep"

/** One recorded step and the sequence number main assigned when it entered the outbox. */
export interface SequencedRecordedStep {
  readonly seq: number
  readonly step: RecordedBrowserStep
}
