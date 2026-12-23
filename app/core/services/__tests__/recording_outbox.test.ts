import { describe, expect, it } from "vitest"
import type { BrowserRecordingStatus } from "@shared/types/BrowserRecordingStatus"
import type { RecordedBrowserStep } from "@shared/types/RecordedBrowserStep"
import { ValidationError } from "../../ipc/errors"
import { RecordingOutbox } from "../recording_outbox"

const STATUS: BrowserRecordingStatus = {
  recordingId: "recording-1",
  workspaceId: "ws",
  workflowId: "wf",
  operation: "record",
  anchorId: "start-1",
}

const step = (stepId: string, url: string): RecordedBrowserStep => ({
  stepId,
  config: { action: "navigate", url },
})

describe("RecordingOutbox", () => {
  it("assigns seq from 1, keeps first-arrival order and the latest config per step", () => {
    const outbox = new RecordingOutbox()
    const first = step("a", "https://x.test/1")
    const second = step("b", "https://x.test/2")
    const updated = step("a", "https://x.test/3")
    expect(outbox.append(first)).toBe(1)
    expect(outbox.append(second)).toBe(2)
    expect(outbox.append(updated)).toBe(3)
    const active = outbox.resume(STATUS, true)
    expect(active).toEqual({
      status: STATUS,
      active: true,
      lastSeq: 3,
      acknowledgedStepIds: [],
      steps: [
        { seq: 3, step: updated },
        { seq: 2, step: second },
      ],
    })
    expect(Object.keys(active.steps[0] ?? {})).toEqual(["seq", "step"])
    expect(outbox.end()).toBe(3)
    expect(outbox.resume(STATUS, false)).toEqual({
      status: STATUS,
      active: false,
      lastSeq: 3,
      acknowledgedStepIds: [],
      steps: [
        { seq: 3, step: updated },
        { seq: 2, step: second },
      ],
    })
  })

  it("returns no steps, no acknowledged IDs and lastSeq 0 before anything is appended, and end returns 0", () => {
    const outbox = new RecordingOutbox()
    expect(outbox.resume(STATUS, true)).toEqual({
      status: STATUS,
      active: true,
      steps: [],
      lastSeq: 0,
      acknowledgedStepIds: [],
    })
    expect(outbox.end()).toBe(0)
    expect(outbox.settled()).toBe(true)
  })

  it("settles only after the end and an acknowledgement of lastSeq", () => {
    const outbox = new RecordingOutbox()
    outbox.append(step("a", "https://x.test/1"))
    outbox.append(step("b", "https://x.test/2"))
    expect(outbox.settled()).toBe(false)
    outbox.ack(2)
    expect(outbox.settled()).toBe(false)
    expect(outbox.end()).toBe(2)
    expect(outbox.settled()).toBe(true)
  })

  it("acknowledges monotonically, leaving only steps past the ack in the resume", () => {
    const outbox = new RecordingOutbox()
    const a = step("a", "https://x.test/1")
    const b = step("b", "https://x.test/2")
    const a2 = step("a", "https://x.test/3")
    outbox.append(a)
    outbox.append(b)
    outbox.append(a2)
    outbox.ack(2)
    expect(outbox.resume(STATUS, true).steps).toEqual([{ seq: 3, step: a2 }])
    outbox.ack(1)
    expect(outbox.resume(STATUS, true).steps).toEqual([{ seq: 3, step: a2 }])
    outbox.end()
    expect(outbox.settled()).toBe(false)
    outbox.ack(3)
    expect(outbox.settled()).toBe(true)
    expect(outbox.resume(STATUS, false).steps).toEqual([])
  })

  it("recognizes a step acknowledged at first publication while a later update is still unacknowledged", () => {
    const outbox = new RecordingOutbox()
    const a = step("a", "https://x.test/1")
    const b = step("b", "https://x.test/2")
    const a2 = step("a", "https://x.test/3")
    const c = step("c", "https://x.test/4")
    const b2 = step("b", "https://x.test/5")
    outbox.append(a)
    outbox.append(b)
    outbox.append(a2)
    outbox.append(c)
    outbox.append(b2)
    outbox.ack(2)
    const afterTwo = outbox.resume(STATUS, true)
    expect(afterTwo.acknowledgedStepIds).toEqual(["a", "b"])
    expect(afterTwo.steps).toEqual([
      { seq: 3, step: a2 },
      { seq: 5, step: b2 },
      { seq: 4, step: c },
    ])
    expect(Object.keys(afterTwo.steps[1] ?? {})).toEqual(["seq", "step"])
    outbox.ack(4)
    const afterFour = outbox.resume(STATUS, true)
    expect(afterFour.acknowledgedStepIds).toEqual(["a", "b", "c"])
    expect(afterFour.steps).toEqual([{ seq: 5, step: b2 }])
    expect(outbox.end()).toBe(5)
    expect(outbox.settled()).toBe(false)
    outbox.ack(5)
    expect(outbox.settled()).toBe(true)
    expect(outbox.resume(STATUS, false)).toEqual({
      status: STATUS,
      active: false,
      steps: [],
      lastSeq: 5,
      acknowledgedStepIds: ["a", "b", "c"],
    })
  })

  it("preserves ordered acknowledged IDs across restore and later acknowledgements", () => {
    const outbox = new RecordingOutbox()
    const a = step("a", "https://x.test/1")
    const b = step("b", "https://x.test/2")
    const a2 = step("a", "https://x.test/3")
    const c = step("c", "https://x.test/4")
    outbox.append(a)
    outbox.append(b)
    outbox.append(a2)
    outbox.append(c)
    outbox.ack(2)
    const pending = outbox.resume(STATUS, true)
    const saved = {
      status: pending.status,
      steps: pending.steps,
      lastSeq: pending.lastSeq,
      acknowledgedStepIds: pending.acknowledgedStepIds,
    }
    expect(saved.acknowledgedStepIds).toEqual(["a", "b"])
    expect(saved.steps).toEqual([
      { seq: 3, step: a2 },
      { seq: 4, step: c },
    ])

    const restored = RecordingOutbox.restore(saved)
    expect(restored.resume(STATUS, false)).toEqual({
      status: STATUS,
      active: false,
      lastSeq: 4,
      acknowledgedStepIds: ["a", "b"],
      steps: [
        { seq: 3, step: a2 },
        { seq: 4, step: c },
      ],
    })
    restored.ack(3)
    expect(restored.resume(STATUS, false)).toEqual({
      status: STATUS,
      active: false,
      lastSeq: 4,
      acknowledgedStepIds: ["a", "b"],
      steps: [{ seq: 4, step: c }],
    })
    restored.ack(4)
    expect(restored.settled()).toBe(true)
    expect(restored.resume(STATUS, false)).toEqual({
      status: STATUS,
      active: false,
      lastSeq: 4,
      acknowledgedStepIds: ["a", "b", "c"],
      steps: [],
    })
  })

  it("keeps first-arrival order when a restored outbox acknowledges later sequence numbers", () => {
    const restored = RecordingOutbox.restore({
      status: STATUS,
      steps: [
        { seq: 3, step: step("a", "https://x.test/3") },
        { seq: 2, step: step("b", "https://x.test/2") },
      ],
      lastSeq: 3,
      acknowledgedStepIds: [],
    })
    restored.ack(2)
    expect(restored.resume(STATUS, false)).toEqual({
      status: STATUS,
      active: false,
      lastSeq: 3,
      acknowledgedStepIds: ["a", "b"],
      steps: [{ seq: 3, step: step("a", "https://x.test/3") }],
    })
    restored.ack(3)
    expect(restored.settled()).toBe(true)
    expect(restored.resume(STATUS, false)).toEqual({
      status: STATUS,
      active: false,
      lastSeq: 3,
      acknowledgedStepIds: ["a", "b"],
      steps: [],
    })
  })

  it("keeps the persisted acknowledgement order when restoring and acknowledging another step", () => {
    const restored = RecordingOutbox.restore({
      status: STATUS,
      steps: [
        { seq: 2, step: step("b", "https://x.test/2") },
        { seq: 3, step: step("c", "https://x.test/3") },
      ],
      lastSeq: 3,
      acknowledgedStepIds: ["b", "a"],
    })
    expect(restored.resume(STATUS, false).acknowledgedStepIds).toEqual(["b", "a"])
    restored.ack(3)
    expect(restored.resume(STATUS, false).acknowledgedStepIds).toEqual(["b", "a", "c"])
  })

  it("drops acknowledged step configs from resume snapshots", () => {
    const outbox = new RecordingOutbox()
    outbox.append(step("a", "https://x.test/ACKNOWLEDGED-CONFIG-MARKER"))
    const pending = step("b", "https://x.test/pending")
    outbox.append(pending)
    outbox.ack(1)
    const snapshot = outbox.resume(STATUS, true)
    expect(snapshot.acknowledgedStepIds).toEqual(["a"])
    expect(snapshot.steps).toEqual([{ seq: 2, step: pending }])
    expect(JSON.stringify(snapshot)).not.toContain("ACKNOWLEDGED-CONFIG-MARKER")
  })

  it.each([-1, 1.5, 3])("refuses an invalid acknowledgement %j without changing state", (seq) => {
    const outbox = new RecordingOutbox()
    outbox.append(step("a", "https://x.test/1"))
    outbox.append(step("b", "https://x.test/2"))
    expect(() => outbox.ack(seq)).toThrow(ValidationError)
    expect(outbox.resume(STATUS, true).steps).toHaveLength(2)
    expect(outbox.resume(STATUS, true).acknowledgedStepIds).toEqual([])
  })

  it("allows acknowledging 0 for an empty recording", () => {
    const outbox = new RecordingOutbox()
    outbox.end()
    expect(() => outbox.ack(0)).not.toThrow()
    expect(outbox.settled()).toBe(true)
  })
})
