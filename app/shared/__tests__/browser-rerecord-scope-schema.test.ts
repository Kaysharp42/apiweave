import { describe, expect, it } from "vitest"
import { BrowserRecordingRequestSchema } from "../zod-schemas/BrowserRecordingRequestSchema"
import { BrowserReplayRequestSchema } from "../zod-schemas/BrowserReplayRequestSchema"
import { BrowserRerecordScopeSchema } from "../zod-schemas/BrowserRerecordScopeSchema"

const digest = "0123456789abcdef".repeat(4)

const scope = {
  predecessorId: "open",
  replacedIds: ["a", "b"],
  successorId: "api",
  frameId: "frame-recording-1",
  digest,
}

const recordingRequest = {
  workspaceId: "ws",
  workflowId: "wf",
  environmentId: null,
  startUrl: "https://dev.test/",
  anchorId: "start",
}

const replayRequest = {
  workspaceId: "ws",
  workflowId: "wf",
  environmentId: null,
  nodeId: "a",
}

const omit = (source: Record<string, unknown>, key: string): Record<string, unknown> =>
  Object.fromEntries(Object.entries(source).filter(([entry]) => entry !== key))

describe("BrowserRerecordScopeSchema", () => {
  it("accepts a complete scope with a lowercase SHA-256 hex digest", () => {
    expect(BrowserRerecordScopeSchema.safeParse(scope).success).toBe(true)
  })

  it("accepts null successor and frame", () => {
    expect(
      BrowserRerecordScopeSchema.safeParse({ ...scope, successorId: null, frameId: null }).success,
    ).toBe(true)
  })

  it.each([
    ["a missing field", omit(scope, "successorId")],
    ["an extra field", { ...scope, rawConfigs: [{ action: "click" }] }],
    ["an empty predecessor", { ...scope, predecessorId: "" }],
    ["an empty successor", { ...scope, successorId: "" }],
    ["an empty frame", { ...scope, frameId: "" }],
    ["an empty replaced id", { ...scope, replacedIds: [""] }],
    ["no replaced ids", { ...scope, replacedIds: [] }],
    ["duplicate replaced ids", { ...scope, replacedIds: ["a", "a"] }],
    ["a non-string replaced id", { ...scope, replacedIds: ["a", 2] }],
    ["a short digest", { ...scope, digest: "a".repeat(63) }],
    ["a long digest", { ...scope, digest: "a".repeat(65) }],
    ["an uppercase digest", { ...scope, digest: "A".repeat(64) }],
    ["a non-hex digest", { ...scope, digest: "g".repeat(64) }],
    ["a missing digest", omit(scope, "digest")],
  ])("rejects %s", (_what, candidate) => {
    expect(BrowserRerecordScopeSchema.safeParse(candidate).success).toBe(false)
  })
})

describe("BrowserRecordingRequestSchema anchorId", () => {
  it("accepts a request with a non-empty anchor", () => {
    expect(BrowserRecordingRequestSchema.safeParse(recordingRequest).success).toBe(true)
  })

  it.each([
    ["missing", omit(recordingRequest, "anchorId")],
    ["empty", { ...recordingRequest, anchorId: "" }],
    ["non-string", { ...recordingRequest, anchorId: null }],
  ])("rejects a request whose anchorId is %s", (_what, candidate) => {
    expect(BrowserRecordingRequestSchema.safeParse(candidate).success).toBe(false)
  })
})

describe("BrowserReplayRequestSchema rerecordScope", () => {
  it("accepts a replay request without a scope", () => {
    expect(BrowserReplayRequestSchema.safeParse(replayRequest).success).toBe(true)
  })

  it("accepts a replay request with a valid scope", () => {
    expect(BrowserReplayRequestSchema.safeParse({ ...replayRequest, rerecordScope: scope }).success).toBe(true)
  })

  it.each([
    ["an invalid digest", { ...scope, digest: "A".repeat(64) }],
    ["no replaced ids", { ...scope, replacedIds: [] }],
    ["duplicate replaced ids", { ...scope, replacedIds: ["a", "a"] }],
    ["an extra scope field", { ...scope, nodeId: "a" }],
  ])("rejects a replay request with %s", (_what, invalidScope) => {
    expect(BrowserReplayRequestSchema.safeParse({ ...replayRequest, rerecordScope: invalidScope }).success).toBe(false)
  })

  it("rejects an extra top-level field", () => {
    expect(BrowserReplayRequestSchema.safeParse({ ...replayRequest, anchorId: "a" }).success).toBe(false)
  })
})
