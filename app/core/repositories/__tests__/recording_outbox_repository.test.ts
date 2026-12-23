import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { RecordingOutbox } from "../../services/recording_outbox"
import { initDatabase, type InitializedDatabase } from "../../db"
import { RECORDING_OUTBOX_KEY, RecordingOutboxRepository, type PersistedRecordingOutbox } from "../index"

const LOCATOR = { kind: "role", role: "button", name: "Save" } as const
const DIGEST = "0123456789abcdef".repeat(4)

const SAVED: PersistedRecordingOutbox = {
  status: {
    recordingId: "recording-1",
    workspaceId: "ws-1",
    workflowId: "wf-1",
    operation: "record",
    anchorId: "start-1",
  },
  steps: [
    { seq: 1, step: { stepId: "browser-1", config: { action: "fill", locator: LOCATOR, value: "hello" } } },
    { seq: 2, step: { stepId: "browser-2", config: { action: "navigate", url: "https://x.test" } } },
  ],
  lastSeq: 2,
  acknowledgedStepIds: ["browser-saved"],
}

const SCOPE = {
  predecessorId: "start-1",
  replacedIds: ["browser-1", "browser-2"],
  successorId: "end-1",
  frameId: "frame-rec",
  digest: DIGEST,
}

const RERECORD: PersistedRecordingOutbox = {
  status: {
    recordingId: "recording-2",
    workspaceId: "ws-1",
    workflowId: "wf-1",
    operation: "rerecord",
    nodeId: "browser-1",
    rerecordScope: SCOPE,
  },
  steps: [
    { seq: 1, step: { stepId: "browser-new-1", config: { action: "navigate", url: "https://x.test/new" } } },
  ],
  lastSeq: 1,
  acknowledgedStepIds: ["browser-1", "browser-2"],
}

const RERECORD_NULL_ENDS: PersistedRecordingOutbox = {
  status: {
    recordingId: "recording-3",
    workspaceId: "ws-1",
    workflowId: "wf-1",
    operation: "rerecord",
    nodeId: "browser-1",
    rerecordScope: {
      predecessorId: "start-1",
      replacedIds: ["browser-1"],
      successorId: null,
      frameId: null,
      digest: DIGEST,
    },
  },
  steps: SAVED.steps,
  lastSeq: 2,
  acknowledgedStepIds: [],
}

const RECORD_AFTER: PersistedRecordingOutbox = {
  status: {
    recordingId: "recording-4",
    workspaceId: "ws-1",
    workflowId: "wf-1",
    operation: "record-after",
    nodeId: "browser-1",
  },
  steps: SAVED.steps,
  lastSeq: 2,
  acknowledgedStepIds: ["browser-1"],
}

const ACKNOWLEDGED_WITH_NEWER_UPDATE: PersistedRecordingOutbox = {
  status: SAVED.status,
  steps: [
    { seq: 3, step: { stepId: "browser-1", config: { action: "navigate", url: "https://x.test/later" } } },
  ],
  lastSeq: 3,
  acknowledgedStepIds: ["browser-1", "browser-2"],
}

let db: InitializedDatabase
let outbox: RecordingOutboxRepository

beforeEach(() => {
  db = initDatabase({ databasePath: ":memory:" })
  outbox = new RecordingOutboxRepository(db.kvStore)
})

afterEach(() => db.close())

function rawRow(): string | undefined {
  return db.kvStore.get<{ value: string }>("SELECT value FROM app_settings WHERE key = ?", [RECORDING_OUTBOX_KEY])?.value
}

function omit(value: object, key: string): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...value }
  delete copy[key]
  return copy
}

describe("RecordingOutboxRepository", () => {
  it("stores and loads the template-only outbox under browser.recording.outbox, including the selected anchor and acknowledged membership", () => {
    expect(RECORDING_OUTBOX_KEY).toBe("browser.recording.outbox")
    outbox.save(SAVED)
    const loaded = outbox.load()
    expect(loaded).toStrictEqual(SAVED)
    expect(loaded?.status.anchorId).toBe("start-1")
    expect(loaded?.acknowledgedStepIds).toEqual(["browser-saved"])
    expect(JSON.parse(rawRow() ?? "{}")).toEqual(SAVED)
  })

  it.each([
    ["a re-record with its ordered replacement scope", RERECORD],
    ["a re-record with null successor and frame", RERECORD_NULL_ENDS],
    ["a record-after intent", RECORD_AFTER],
    ["an acknowledged step with a newer unacknowledged update", ACKNOWLEDGED_WITH_NEWER_UPDATE],
  ])("round-trips %s", (_what, saved) => {
    outbox.save(saved)
    expect(outbox.load()).toStrictEqual(saved)
  })

  it("stores no plaintext config for an acknowledged step", () => {
    const box = new RecordingOutbox()
    box.append({
      stepId: "browser-acked",
      config: { action: "fill", locator: LOCATOR, value: "ACKNOWLEDGED-CONFIG-MARKER" },
    })
    box.append({
      stepId: "browser-pending",
      config: { action: "navigate", url: "https://x.test/pending" },
    })
    box.ack(1)
    const pending = box.resume(SAVED.status, true)
    const persisted: PersistedRecordingOutbox = {
      status: pending.status,
      steps: pending.steps,
      lastSeq: pending.lastSeq,
      acknowledgedStepIds: pending.acknowledgedStepIds,
    }
    outbox.save(persisted)
    expect(rawRow()).not.toContain("ACKNOWLEDGED-CONFIG-MARKER")
    expect(outbox.load()).toStrictEqual(persisted)
    expect(outbox.load()?.acknowledgedStepIds).toEqual(["browser-acked"])
  })

  it("deletes the stored outbox", () => {
    outbox.save(SAVED)
    outbox.delete()
    expect(outbox.load()).toBeUndefined()
    expect(rawRow()).toBeUndefined()
  })

  it("drops a corrupt JSON row without throwing", () => {
    db.kvStore.set("INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)", [RECORDING_OUTBOX_KEY, "{not json"])
    expect(outbox.load()).toBeUndefined()
    expect(rawRow()).toBeUndefined()
  })

  it("refuses to save invalid intent or duplicate acknowledged IDs", () => {
    expect(() =>
      outbox.save({
        ...SAVED,
        status: { ...SAVED.status, anchorId: "" },
      }),
    ).toThrow()
    expect(() =>
      outbox.save({
        ...SAVED,
        acknowledgedStepIds: ["browser-saved", "browser-saved"],
      }),
    ).toThrow()
  })

  it.each([
    ["an extra config property", { ...SAVED, steps: [{ seq: 1, step: { stepId: "browser-1", config: { action: "navigate", url: "https://x.test", extra: true } } }], lastSeq: 1 }],
    ["unknown top-level properties", { ...SAVED, rawEvent: { key: "a" } }],
    ["a step past the last sequence", { ...SAVED, lastSeq: 1 }],
    ["no remaining steps", { ...SAVED, steps: [], lastSeq: 0 }],
    ["a status missing a workflow", { ...SAVED, status: { recordingId: "recording-1", workspaceId: "ws-1", operation: "record", anchorId: "start-1" } }],
    ["unknown status fields", { ...SAVED, status: { ...SAVED.status, launch: "other" } }],
    ["a duplicate step sequence", { ...SAVED, steps: [SAVED.steps[0], { seq: 1, step: { stepId: "browser-3", config: { action: "navigate", url: "https://y.test" } } }], lastSeq: 2 }],
    ["duplicate step IDs", { ...SAVED, steps: [SAVED.steps[0], { seq: 2, step: { stepId: "browser-1", config: { action: "navigate", url: "https://y.test" } } }], lastSeq: 2 }],
    ["no acknowledged step IDs", { status: SAVED.status, steps: SAVED.steps, lastSeq: SAVED.lastSeq }],
    ["duplicate acknowledged step IDs", { ...SAVED, acknowledgedStepIds: ["browser-saved", "browser-saved"] }],
    ["an empty acknowledged step ID", { ...SAVED, acknowledgedStepIds: [""] }],
    ["a non-string acknowledged step ID", { ...SAVED, acknowledgedStepIds: [7] }],
    ["a record without an anchor", { ...SAVED, status: omit(SAVED.status, "anchorId") }],
    ["a record with an empty anchor", { ...SAVED, status: { ...SAVED.status, anchorId: "" } }],
    ["a record with a non-string anchor", { ...SAVED, status: { ...SAVED.status, anchorId: 42 } }],
    ["a record with an unrelated node ID", { ...SAVED, status: { ...SAVED.status, nodeId: "browser-1" } }],
    ["a record with an unrelated re-record scope", { ...SAVED, status: { ...SAVED.status, rerecordScope: SCOPE } }],
    ["a re-record without a node ID", { ...SAVED, status: { recordingId: "recording-2", workspaceId: "ws-1", workflowId: "wf-1", operation: "rerecord", rerecordScope: SCOPE } }],
    ["a re-record without a scope", { ...SAVED, status: { recordingId: "recording-2", workspaceId: "ws-1", workflowId: "wf-1", operation: "rerecord", nodeId: "browser-1" } }],
    ["a re-record whose node does not match the first replaced step", { ...SAVED, status: { ...RERECORD.status, nodeId: "browser-2" } }],
    ["a re-record with an unrelated anchor", { ...SAVED, status: { ...RERECORD.status, anchorId: "start-1" } }],
    ["a re-record with an empty replaced step list", { ...SAVED, status: { ...RERECORD.status, rerecordScope: { ...SCOPE, replacedIds: [] } } }],
    ["a re-record with duplicate replaced step IDs", { ...SAVED, status: { ...RERECORD.status, rerecordScope: { ...SCOPE, replacedIds: ["browser-1", "browser-1"] } } }],
    ["a re-record with an uppercase digest", { ...SAVED, status: { ...RERECORD.status, rerecordScope: { ...SCOPE, digest: DIGEST.toUpperCase() } } }],
    ["a re-record with a short digest", { ...SAVED, status: { ...RERECORD.status, rerecordScope: { ...SCOPE, digest: DIGEST.slice(0, 63) } } }],
    ["a re-record with a non-hex digest", { ...SAVED, status: { ...RERECORD.status, rerecordScope: { ...SCOPE, digest: "z".repeat(64) } } }],
    ["a re-record with a non-string predecessor", { ...SAVED, status: { ...RERECORD.status, rerecordScope: { ...SCOPE, predecessorId: 4 } } }],
    ["a re-record scope with an unrelated field", { ...SAVED, status: { ...RERECORD.status, rerecordScope: { ...SCOPE, anchorId: "start-1" } } }],
    ["a record-after without a node ID", { ...SAVED, status: { recordingId: "recording-4", workspaceId: "ws-1", workflowId: "wf-1", operation: "record-after" } }],
    ["a record-after with an empty node ID", { ...SAVED, status: { ...RECORD_AFTER.status, nodeId: "" } }],
    ["a record-after with an unrelated anchor", { ...SAVED, status: { ...RECORD_AFTER.status, anchorId: "start-1" } }],
    ["a record-after with an unrelated re-record scope", { ...SAVED, status: { ...RECORD_AFTER.status, rerecordScope: SCOPE } }],
    ["a persisted re-pick", { ...SAVED, status: { recordingId: "recording-5", workspaceId: "ws-1", workflowId: "wf-1", operation: "repick", nodeId: "browser-1" } }],
  ])("drops an invalid row with %s", (_what, value) => {
    db.kvStore.set("INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)", [RECORDING_OUTBOX_KEY, JSON.stringify(value)])
    expect(outbox.load()).toBeUndefined()
    expect(rawRow()).toBeUndefined()
  })
})
