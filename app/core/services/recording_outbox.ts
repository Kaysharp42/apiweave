import type { BrowserRecordingResume } from "@shared/types/BrowserRecordingResume"
import type { BrowserRecordingStatus } from "@shared/types/BrowserRecordingStatus"
import type { RecordedBrowserStep } from "@shared/types/RecordedBrowserStep"
import type { SequencedRecordedStep } from "@shared/types/SequencedRecordedStep"
import { ValidationError } from "../ipc/errors"
import type { PersistedRecordingOutbox } from "../repositories/RecordingOutboxRepository"

/** One step in the outbox: first publication decides acknowledged membership, latest seq the pending config. */
interface OutboxEntry {
  readonly firstSeq: number
  readonly seq: number
  readonly step: RecordedBrowserStep
}

/**
 * The steps of one recording, in publish order, until the renderer has saved
 * them. It holds only the converter's output templates: the same step objects
 * that are safe for the renderer and the workflow, never raw recorder events
 * or warnings.
 */
export class RecordingOutbox {
  private readonly entries = new Map<string, OutboxEntry>()
  private lastSeq = 0
  private ackedSeq = 0
  private ended = false
  private acknowledgedOrder: string[] = []
  private readonly acknowledged = new Set<string>()

  /** Add a step as a new sequence number; the same stepId replaces its latest config in first-arrival order. */
  public append(step: RecordedBrowserStep): number {
    const seq = ++this.lastSeq
    const previous = this.entries.get(step.stepId)
    const firstSeq = previous?.firstSeq ?? (this.acknowledged.has(step.stepId) ? 0 : seq)
    this.entries.set(step.stepId, { firstSeq, seq, step })
    return seq
  }

  /** Mark the recording over and return its last step sequence number, or 0 if there were none. */
  public end(): number {
    this.ended = true
    return this.lastSeq
  }

  /** Record that every step up to `seq` is saved. Monotonic: a lower sequence number is a no-op. */
  public ack(seq: number): void {
    if (!Number.isInteger(seq) || seq < 0) {
      throw new ValidationError("A recording acknowledgement must be a non-negative integer sequence number.")
    }
    if (seq > this.lastSeq) {
      throw new ValidationError(`A recording acknowledgement cannot pass the last step (${this.lastSeq}).`)
    }
    if (seq <= this.ackedSeq) return
    this.ackedSeq = seq
    for (const [stepId, entry] of this.entries) {
      if (entry.firstSeq > this.ackedSeq || this.acknowledged.has(stepId)) continue
      this.acknowledged.add(stepId)
      this.acknowledgedOrder.push(stepId)
    }
  }

  /** The steps whose latest config is not acknowledged yet, in first-arrival order. */
  public resume(status: BrowserRecordingStatus, active: boolean): BrowserRecordingResume {
    return {
      status,
      active,
      steps: this.unacknowledged(),
      lastSeq: this.lastSeq,
      acknowledgedStepIds: [...this.acknowledgedOrder],
    }
  }

  /** Rebuild an outbox persisted before an app quit; that recording is over, so it is ended. */
  public static restore(saved: PersistedRecordingOutbox): RecordingOutbox {
    const outbox = new RecordingOutbox()
    outbox.lastSeq = saved.lastSeq
    outbox.ended = true
    outbox.acknowledgedOrder = [...saved.acknowledgedStepIds]
    for (const stepId of outbox.acknowledgedOrder) outbox.acknowledged.add(stepId)
    const firstSeqs = restoreFirstSeqs(saved.steps.filter((entry) => !outbox.acknowledged.has(entry.step.stepId)))
    for (const entry of saved.steps) {
      outbox.entries.set(entry.step.stepId, {
        firstSeq: firstSeqs.get(entry.step.stepId) ?? 0,
        seq: entry.seq,
        step: entry.step,
      })
    }
    return outbox
  }

  /** True once the recording ended and every step was acknowledged. */
  public settled(): boolean {
    return this.ended && this.ackedSeq >= this.lastSeq
  }

  private unacknowledged(): SequencedRecordedStep[] {
    const steps: SequencedRecordedStep[] = []
    for (const entry of this.entries.values()) {
      if (entry.seq > this.ackedSeq) steps.push({ seq: entry.seq, step: entry.step })
    }
    return steps
  }
}

/**
 * Reconstruct first-publication sequences for restored pending steps. Their
 * persisted order is first-arrival order, so first publications strictly
 * increase; walk backwards to keep each as late as its latest seq allows.
 */
function restoreFirstSeqs(steps: readonly SequencedRecordedStep[]): Map<string, number> {
  const firstSeqs = new Map<string, number>()
  let next = Number.POSITIVE_INFINITY
  for (const entry of [...steps].reverse()) {
    const firstSeq = Math.min(entry.seq, next - 1)
    firstSeqs.set(entry.step.stepId, firstSeq)
    next = firstSeq
  }
  return firstSeqs
}
