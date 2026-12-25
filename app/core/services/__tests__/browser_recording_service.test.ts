import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import type { Page } from "playwright-core"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import type { BrowserRecordingEvent } from "@shared/types/BrowserRecordingEvent"
import type { BrowserRecordingStatus } from "@shared/types/BrowserRecordingStatus"
import type { BrowserRerecordScope } from "@shared/types/BrowserRerecordScope"
import type { RecordedBrowserStep } from "@shared/types/RecordedBrowserStep"
import type { WorkflowNode } from "@shared/types/WorkflowNode"
import { initDatabase, type InitializedDatabase } from "../../db"
import { getLogger } from "../../logging/logger"
import { ConflictError, ValidationError } from "../../ipc/errors"
import { RECORDING_OUTBOX_KEY, RecordingOutboxRepository, RunRepository, WorkflowRepository, WorkspaceRepository } from "../../repositories"
import { BROWSER_SEARCH_TIMEOUT_MS, BROWSER_TEST_TIMEOUT_MS, findTestBrowser } from "../../runner/__tests__/browser_test_channel"
import type { PickOutcome } from "../../runner/browser/pick"
import { BrowserRecording, type NewRecordingOptions, type RecordingListener, type RecordingOptions } from "../../runner/browser/recording"
import { DynamicFunctions } from "../../runner/dynamic_functions"
import { FixedClockProvider, SeededRandomProvider } from "../../runner/harness/providers"
import { SafeHttp } from "../../runner/safe_http"
import { RunScheduler } from "../../runner/scheduler"
import { BrowserRecordingService, QUIT_ACK_BUDGET_MS, type BrowserRecordingDeps } from "../browser_recording_service"
import { replayToNode, type ReplayOutcome, type ReplayRequest } from "../browser_replay"

const WORKSPACE = "ws-1"
const ENVIRONMENT = "env-1"
const WORKFLOW = "wf-1"
const OTHER_WORKFLOW = "wf-2"
const RECORDING_ID = "recording-1700000000000"
/** Stands in for the page a replay left open: the fakes below never touch it. */
const REPLAYED_PAGE = {} as Page
const DELETE_BUTTON = { kind: "role", role: "button", name: "Delete" } as const
const WORKFLOW_NODES = [
  { nodeId: "a", type: "browser", config: { action: "fill", value: "{{secrets.UNSET_PASSWORD_1}}" } },
  { nodeId: "open", type: "browser", config: { action: "navigate", url: "{{env.BASE_URL}}/orders" } },
  { nodeId: "delete", type: "browser", config: { action: "click", locator: DELETE_BUTTON, dialog: "accept" } },
  { nodeId: "gap", type: "browser", config: { action: "needs-review", reason: "upload" } },
  { nodeId: "gap-with-locator", type: "browser", config: { action: "needs-review", reason: "upload", locator: DELETE_BUTTON } },
  { nodeId: "popup-gap", type: "browser", config: { action: "needs-review", reason: "popup" } },
  { nodeId: "delivery-unproven-gap", type: "browser", config: { action: "needs-review", reason: "delivery-unproven" } },
  { nodeId: "input-before-recorder-gap", type: "browser", config: { action: "needs-review", reason: "input-before-recorder" } },
  { nodeId: "measured", type: "browser", config: { action: "click", locator: DELETE_BUTTON, position: { status: "measured", x: 20, y: 50, width: 200, height: 100 } } },
  { nodeId: "api", type: "http-request", config: { method: "GET", url: "https://x.test" } },
  { nodeId: "start", type: "start", config: {} },
  { nodeId: "frame", type: "group", config: {} },
  { nodeId: "note", type: "note", config: {} },
]

const stepAt = (index: number): RecordedBrowserStep => ({
  stepId: `browser-1700000000000-${index}`,
  config: { action: "navigate", url: `https://x.test/${index}` },
})

interface Harness {
  readonly service: BrowserRecordingService
  readonly events: BrowserRecordingEvent[]
  readonly started: NewRecordingOptions[]
  readonly attached: RecordingOptions[]
  readonly replays: ReplayRequest[]
  /** How many times a replayed browser was closed. */
  readonly closed: () => number
}

function harness(overrides: Partial<BrowserRecordingDeps> = {}): Harness {
  const events: BrowserRecordingEvent[] = []
  const started: NewRecordingOptions[] = []
  const attached: RecordingOptions[] = []
  const replays: ReplayRequest[] = []
  let closed = 0
  const secretsByScope: Record<string, Array<{ name: string }>> = {
    [WORKSPACE]: [{ name: "TEST_PASSWORD" }, { name: "API_KEY" }],
    [ENVIRONMENT]: [{ name: "API_KEY" }, { name: "EMPTY" }],
  }
  const plaintext: Record<string, string> = { TEST_PASSWORD: "fixture-pass-2468", API_KEY: "env-key-1234", EMPTY: "" }
  const service = new BrowserRecordingService({
    workflows: {
      getByIdInWorkspace: (workflowId, workspaceId) => {
        if (workspaceId !== WORKSPACE) return undefined
        if (workflowId === WORKFLOW) return { nodes: WORKFLOW_NODES, variables: { site: "https://shop.test", orderId: 42 } }
        if (workflowId === OTHER_WORKFLOW) return { nodes: [] }
        return undefined
      },
    },
    environments: {
      getById: (environmentId) => (environmentId === ENVIRONMENT ? { workspaceId: WORKSPACE } : undefined),
      resolveEffectiveVariables: () => ({ BASE_URL: "http://127.0.0.1:4777", TEST_EMAIL: "ada@acme.test", RETRIES: 3 }),
    },
    secrets: {
      list: async (_workspaceId, _scopeType, scopeId) => secretsByScope[scopeId] ?? [],
      resolvePlaintext: async (name) => ({ plaintext: plaintext[name] ?? null }),
    },
    launch: () => ({ channel: "msedge" }),
    machine: () => ({}),
    publish: (event) => events.push(event),
    now: () => 1_700_000_000_000,
    record: async (options) => {
      started.push(options)
      return { stop: async () => options.listener.ended() }
    },
    replay: async (replayRequest) => {
      replays.push(replayRequest)
      return { kind: "page", page: REPLAYED_PAGE, close: async () => void closed++ }
    },
    attach: async (_page, options) => {
      attached.push(options)
      return { stop: async () => options.listener.ended() }
    },
    pick: async () => ({ kind: "locator", locator: { kind: "role", role: "button", name: "Remove" } }),
    ...overrides,
  })
  return { service, events, started, attached, replays, closed: () => closed }
}

const request = { workspaceId: WORKSPACE, workflowId: WORKFLOW, environmentId: ENVIRONMENT, anchorId: "start", startUrl: "{{env.BASE_URL}}/login" }

const replayRequestBase = { workspaceId: WORKSPACE, workflowId: WORKFLOW, environmentId: ENVIRONMENT, nodeId: "delete" }

/** A complete scope for re-recording from `nodeId`, valid for the fixture's chain. */
function scopeFor(nodeId: string, overrides: Partial<BrowserRerecordScope> = {}): BrowserRerecordScope {
  return {
    predecessorId: "open",
    replacedIds: [nodeId],
    successorId: null,
    frameId: null,
    digest: "a".repeat(64),
    ...overrides,
  }
}

/** A replay request whose scope replaces the chain from `nodeId`. */
function rerecordRequest(nodeId = "delete", scope: BrowserRerecordScope = scopeFor(nodeId)) {
  return { ...replayRequestBase, nodeId, rerecordScope: scope }
}

describe("BrowserRecordingService", () => {
  it("starts a headed recording with the environment's values and every secret in scope", async () => {
    const { service, started } = harness()
    const status = await service.start(request)
    expect(status).toEqual({ recordingId: "recording-1700000000000", workspaceId: WORKSPACE, workflowId: WORKFLOW, operation: "record", anchorId: "start" })
    expect(service.status()).toEqual({ status, active: true, steps: [], lastSeq: 0, acknowledgedStepIds: [] })
    const options = started[0]
    expect(options?.launch).toEqual({ channel: "msedge", headless: false })
    expect(options?.startUrl).toBe("http://127.0.0.1:4777/login")
    expect(options?.values).toEqual({
      env: { BASE_URL: "http://127.0.0.1:4777", TEST_EMAIL: "ada@acme.test" },
      secrets: { TEST_PASSWORD: "fixture-pass-2468", API_KEY: "env-key-1234" },
      addressVariables: {},
    })
    expect([...(options?.takenSecretNames ?? [])]).toEqual(["UNSET_PASSWORD_1"])
    expect([options?.newStepId(), options?.newStepId()]).toEqual(["browser-1700000000000-1", "browser-1700000000000-2"])
  })

  it("publishes steps, warnings and the end under the recording's ids, and frees the slot when it ends", async () => {
    const { service, events, started } = harness()
    const status = await service.start(request)
    const listener = started[0]?.listener
    const step = { stepId: "browser-1", config: { action: "navigate" as const, url: "{{env.BASE_URL}}/login" } }
    listener?.step(step)
    listener?.warning("popup")
    await service.stop()
    expect(events.map((event) => event.kind)).toEqual(["started", "step", "warning", "ended"])
    expect(events.every((event) => event.recordingId === "recording-1700000000000" && event.workflowId === WORKFLOW)).toBe(true)
    expect(service.status()).toEqual({ status, active: false, steps: [{ seq: 1, step }], lastSeq: 1, acknowledgedStepIds: [] })
  })

  it("runs one recording at a time", async () => {
    const { service } = harness()
    await service.start(request)
    await expect(service.start(request)).rejects.toThrow(/already running/)
    await service.stop()
    await expect(service.start(request)).resolves.toBeDefined()
  })

  it("is free again when the browser is closed before the start returns", async () => {
    const { service } = harness({
      record: async (options) => {
        options.listener.ended()
        return { stop: async () => undefined }
      },
    })
    await service.start(request)
    expect(service.status()).toBeNull()
  })

  it("publishes nothing when the start fails, though the recorder had already sent a step", async () => {
    const { service, events } = harness({
      record: async (options) => {
        options.listener.step({ stepId: "browser-1", config: { action: "navigate", url: "{{env.BASE_URL}}/login" } })
        options.listener.warning("popup")
        options.listener.ended()
        throw new Error("Browser step: the start page could not be opened: net::ERR_CONNECTION_REFUSED")
      },
    })
    await expect(service.start(request)).rejects.toThrow(/could not start: the start page could not be opened/)
    expect(events).toEqual([])
    expect(service.status()).toBeNull()
  })

  it("publishes what the recorder sent before the start returned, in order, once it has", async () => {
    let reported: () => void = () => undefined
    let release: () => void = () => undefined
    const emitted = new Promise<void>((resolve) => (reported = resolve))
    const gate = new Promise<void>((resolve) => (release = resolve))
    const step = { stepId: "browser-1", config: { action: "navigate" as const, url: "{{env.BASE_URL}}/login" } }
    const { service, events } = harness({
      record: async (options) => {
        options.listener.step(step)
        options.listener.warning("popup")
        // The user closes the browser the moment it opens.
        options.listener.ended()
        reported()
        await gate
        return { stop: async () => undefined }
      },
    })
    const starting = service.start(request)
    await emitted
    expect(events).toEqual([])
    release()
    const status = await starting
    expect(status).toBeDefined()
    expect(events.map((event) => event.kind)).toEqual(["started", "step", "warning", "ended"])
    expect(events.every((event) => event.recordingId === "recording-1700000000000" && event.workflowId === WORKFLOW)).toBe(true)
    expect(service.status()).toEqual({ status, active: false, steps: [{ seq: 1, step }], lastSeq: 1, acknowledgedStepIds: [] })
  })

  it("fills the workflow's stored variables in the start address, and remembers which it used", async () => {
    const { service, started } = harness()
    await service.start({ ...request, startUrl: "{{variables.site}}/orders/{{ variables.orderId }}" })
    expect(started[0]?.startUrl).toBe("https://shop.test/orders/42")
    expect(started[0]?.values.addressVariables).toEqual({ site: "https://shop.test", orderId: "42" })
  })

  it("works without an environment: no variables, workspace secrets only", async () => {
    const { service, started } = harness()
    await service.start({ ...request, environmentId: null, startUrl: "https://dev.example.com" })
    expect(started[0]?.values).toEqual({ env: {}, secrets: { TEST_PASSWORD: "fixture-pass-2468", API_KEY: "env-key-1234" }, addressVariables: {} })
    expect(started[0]?.startUrl).toBe("https://dev.example.com/")
  })

  it.each([
    [{ ...request, startUrl: "{{env.MISSING}}/x" }, /env\.MISSING/],
    [{ ...request, startUrl: "{{env.BASE_URL}}/{{variables.extractedLater}}" }, /variables\.extractedLater/],
    [{ ...request, startUrl: "https://x.test/?t={{secrets.API_KEY}}" }, /cannot use a secret/],
    [{ ...request, startUrl: "https://x.test/{{uuid()}}" }, /cannot use \{\{uuid\(\)\}\}/],
    [{ ...request, startUrl: "dev.example.com" }, /not a valid URL/],
    [{ ...request, startUrl: "file:///etc/hosts" }, /http:\/\/ or https:\/\//],
    [{ ...request, workflowId: "other" }, /workflow not found/],
    [{ ...request, environmentId: "env-elsewhere" }, /environment env-elsewhere not found/],
    [{ ...request, extra: true }, /not valid/],
  ])("refuses %j", async (input, message) => {
    const { service, started } = harness()
    await expect(service.start(input)).rejects.toThrow(message)
    expect(started).toEqual([])
    expect(service.status()).toBeNull()
  })

  it("says why the browser could not start, without the run's prefix, and stays free", async () => {
    const { service } = harness({
      record: async () => {
        throw new Error("Browser step: Microsoft Edge was not found on this machine.")
      },
    })
    await expect(service.start(request)).rejects.toThrow("The recording could not start: Microsoft Edge was not found on this machine.")
    expect(service.status()).toBeNull()
  })
})

const replayRequest = replayRequestBase

/** A replay that runs until Stop aborts it, as a slow run would. */
const replayUntilStopped: BrowserRecordingDeps["replay"] = (_request, signal) =>
  new Promise((resolve) => signal.addEventListener("abort", () => resolve({ kind: "failed", runId: "run-1", status: "cancelled" })))

describe("BrowserRecordingService.repick", () => {
  it("replays up to the step, lets the user pick, and hands the locator over as an event before the end", async () => {
    const { service, events, replays, closed } = harness()
    await expect(service.repick(replayRequest)).resolves.toBeUndefined()
    expect(replays).toEqual([{ workspaceId: WORKSPACE, workflowId: WORKFLOW, environmentId: ENVIRONMENT, stop: { beforeNodeId: "delete" } }])
    expect(events.map((event) => event.kind)).toEqual(["replayed", "picked", "ended"])
    expect(events[1]).toEqual({
      kind: "picked",
      recordingId: "recording-1700000000000",
      workflowId: WORKFLOW,
      nodeId: "delete",
      locator: { kind: "role", role: "button", name: "Remove" },
    })
    expect(closed()).toBe(1)
    expect(service.status()).toBeNull()
  })

  it("picks with the environment's values and the secrets in scope", async () => {
    let seen: unknown
    const { service } = harness({
      pick: async (_page, values) => {
        seen = values
        return { kind: "cancelled" }
      },
    })
    await expect(service.repick(replayRequest)).resolves.toBeUndefined()
    expect(seen).toEqual({
      env: { BASE_URL: "http://127.0.0.1:4777", TEST_EMAIL: "ada@acme.test" },
      secrets: { TEST_PASSWORD: "fixture-pass-2468", API_KEY: "env-key-1234" },
    })
  })

  it("hands over nothing when the user cancels the pick", async () => {
    const { service, events, closed } = harness({ pick: async () => ({ kind: "cancelled" }) })
    await expect(service.repick(replayRequest)).resolves.toBeUndefined()
    expect(events.map((event) => event.kind)).toEqual(["replayed", "ended"])
    expect(closed()).toBe(1)
    expect(service.status()).toBeNull()
  })

  it("re-picks a needs-review gap that has no locator yet, handing over the picked locator only", async () => {
    const { service, events, replays, closed } = harness()
    await expect(service.repick({ ...replayRequest, nodeId: "gap" })).resolves.toBeUndefined()
    expect(replays).toEqual([
      { workspaceId: WORKSPACE, workflowId: WORKFLOW, environmentId: ENVIRONMENT, stop: { beforeNodeId: "gap" } },
    ])
    expect(events).toEqual([
      { kind: "replayed", recordingId: "recording-1700000000000", workflowId: WORKFLOW },
      {
        kind: "picked",
        recordingId: "recording-1700000000000",
        workflowId: WORKFLOW,
        nodeId: "gap",
        locator: { kind: "role", role: "button", name: "Remove" },
      },
      { kind: "ended", recordingId: "recording-1700000000000", workflowId: WORKFLOW, lastSeq: 0 },
    ])
    expect(closed()).toBe(1)
    expect(service.status()).toBeNull()
  })

  it("re-picks a needs-review gap that already has a locator", async () => {
    const { service, events } = harness()
    await expect(service.repick({ ...replayRequest, nodeId: "gap-with-locator" })).resolves.toBeUndefined()
    expect(events.find((event) => event.kind === "picked")).toMatchObject({
      nodeId: "gap-with-locator",
      locator: { kind: "role", role: "button", name: "Remove" },
    })
  })

  it.each([
    ["a step with no element", "open", /nothing to re-pick/],
    ["a popup gap", "popup-gap", /popup gap/],
    ["a click with a measured position", "measured", /Re-record from here/],
    ["another kind of node", "api", /complete browser step/],
    ["an incomplete browser step", "a", /complete browser step/],
    ["a step that is not in the saved workflow", "gone", /step gone not found/],
  ])("refuses %s, and replays nothing", async (_what, nodeId, message) => {
    const { service, replays } = harness()
    await expect(service.repick({ ...replayRequest, nodeId })).rejects.toThrow(message)
    expect(replays).toEqual([])
    expect(service.status()).toBeNull()
  })

  it("is stopped during the replay: cancelled, not an error, and the slot is free", async () => {
    const { service, events } = harness({ replay: replayUntilStopped })
    const repicking = service.repick(replayRequest)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(service.status()).toMatchObject({ status: { operation: "repick", nodeId: "delete" }, active: true, steps: [], lastSeq: 0 })
    await service.stop()
    await expect(repicking).resolves.toBeUndefined()
    expect(events.map((event) => event.kind)).toEqual(["ended"])
    expect(service.status()).toBeNull()
  })

  it("is stopped while the user picks: the browser closes and nothing is picked", async () => {
    let closePicker: () => void = () => undefined
    const { service, events } = harness({
      replay: async () => ({ kind: "page", page: REPLAYED_PAGE, close: async () => closePicker() }),
      pick: () => new Promise((resolve) => (closePicker = () => resolve({ kind: "cancelled" }))),
    })
    const repicking = service.repick(replayRequest)
    await new Promise((resolve) => setTimeout(resolve, 0))
    await service.stop()
    await expect(repicking).resolves.toBeUndefined()
    expect(events.map((event) => event.kind)).toEqual(["replayed", "ended"])
  })

  it.each([
    [{ kind: "failed", runId: "run-1", status: "failed" } as const, /did not pass/],
    [{ kind: "no-page" } as const, /No browser step before this one opens a page/],
  ])("says why there is no page to pick from: %j", async (outcome, message) => {
    const { service, events } = harness({ replay: async () => outcome })
    await expect(service.repick(replayRequest)).rejects.toThrow(message)
    expect(events.map((event) => event.kind)).toEqual(["ended"])
    expect(service.status()).toBeNull()
  })

  it.each([
    [{ kind: "secret" } as const, /shows a secret value/],
    [{ kind: "ambiguous" } as const, /Nothing on the page tells this element apart/],
  ])("does not hand back a pick it cannot store: %j", async (outcome, message) => {
    const { service, events, closed } = harness({ pick: async () => outcome })
    await expect(service.repick(replayRequest)).rejects.toThrow(message)
    expect(events.map((event) => event.kind)).toEqual(["replayed", "ended"])
    expect(closed()).toBe(1)
    expect(service.status()).toBeNull()
  })

  it("shares the one slot with recording", async () => {
    const { service } = harness()
    await service.start(request)
    await expect(service.repick(replayRequest)).rejects.toThrow(/already running/)
  })
})

describe("BrowserRecordingService.rerecord", () => {
  it("replays up to the step, then records from that page under the recording's ids", async () => {
    const { service, events, attached } = harness()
    const status = await service.rerecord(rerecordRequest())
    expect(status).toEqual({
      recordingId: "recording-1700000000000",
      workspaceId: WORKSPACE,
      workflowId: WORKFLOW,
      operation: "rerecord",
      nodeId: "delete",
      rerecordScope: scopeFor("delete"),
    })
    expect(service.status()).toEqual({ status, active: true, steps: [], lastSeq: 0, acknowledgedStepIds: [] })
    const options = attached[0]
    expect(options?.newStepId()).toBe("browser-1700000000000-1")
    expect(options?.values.env).toMatchObject({ BASE_URL: "http://127.0.0.1:4777" })
    const step = { stepId: "browser-1700000000000-1", config: { action: "click" as const, locator: DELETE_BUTTON } }
    options?.listener.step(step)
    await service.stop()
    expect(events.map((event) => event.kind)).toEqual(["started", "step", "ended"])
    expect(service.status()).toEqual({ status, active: false, steps: [{ seq: 1, step }], lastSeq: 1, acknowledgedStepIds: [] })
  })

  it("re-records from a step with no element, such as opening a page", async () => {
    const { service } = harness()
    await expect(service.rerecord(rerecordRequest("open"))).resolves.toMatchObject({ nodeId: "open", rerecordScope: scopeFor("open") })
    await service.stop()
  })

  it("still re-records from a click with a measured position", async () => {
    const { service } = harness()
    await expect(service.rerecord(rerecordRequest("measured"))).resolves.toMatchObject({
      operation: "rerecord",
      nodeId: "measured",
      rerecordScope: scopeFor("measured"),
    })
    await service.stop()
  })

  it("closes the browser and frees the slot when recording cannot start on the page", async () => {
    const { service, events, closed } = harness({
      attach: async () => {
        throw new Error("Browser step: the replayed page has no browser to record in")
      },
    })
    await expect(service.rerecord(rerecordRequest())).rejects.toThrow("The recording could not start: the replayed page has no browser to record in")
    expect(closed()).toBe(1)
    // Only the end: no `started`, or the canvas would say both that it is
    // recording and that nothing was re-recorded.
    expect(events.map((event) => event.kind)).toEqual(["ended"])
    expect(service.status()).toBeNull()
  })

  it("is stopped during the replay: null, and no recording starts", async () => {
    const { service, attached } = harness({ replay: replayUntilStopped })
    const rerecording = service.rerecord(rerecordRequest())
    await new Promise((resolve) => setTimeout(resolve, 0))
    await service.stop()
    await expect(rerecording).resolves.toBeNull()
    expect(attached).toEqual([])
  })

  it("re-records from an incomplete browser step, which recording replaces anyway", async () => {
    const { service, events } = harness()
    await expect(service.rerecord(rerecordRequest("a"))).resolves.toMatchObject({ operation: "rerecord", nodeId: "a" })
    await service.stop()
    expect(events.map((event) => event.kind)).toEqual(["started", "ended"])
  })

  it("is stopped while the secrets are read: nothing is replayed, and the slot is free", async () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => (release = resolve))
    const { service, events, replays, attached } = harness({
      secrets: {
        list: async () => [{ name: "TEST_PASSWORD" }],
        resolvePlaintext: async () => {
          await gate
          return { plaintext: "read-too-late" }
        },
      },
    })
    const rerecording = service.rerecord(rerecordRequest())
    await new Promise((resolve) => setTimeout(resolve, 0))
    // The operation exists, and Stop reaches it, before the replay could start.
    expect(service.status()).toMatchObject({ status: { operation: "rerecord", nodeId: "delete" }, active: true, steps: [], lastSeq: 0 })
    await service.stop()
    release()
    await expect(rerecording).resolves.toBeNull()
    expect(replays).toEqual([])
    expect(attached).toEqual([])
    expect(events.map((event) => event.kind)).toEqual(["ended"])
    expect(service.status()).toBeNull()
    await expect(service.rerecord(rerecordRequest())).resolves.toMatchObject({ operation: "rerecord", nodeId: "delete" })
    await service.stop()
  })

  it.each([
    ["another kind of node", "api", /Only a browser step can be re-recorded from/],
    ["a step that is not in the saved workflow", "gone", /step gone not found/],
  ])("refuses %s, and replays nothing", async (_what, nodeId, message) => {
    const { service, replays } = harness()
    await expect(service.rerecord({ ...replayRequestBase, nodeId, rerecordScope: scopeFor(nodeId) })).rejects.toThrow(message)
    expect(replays).toEqual([])
    expect(service.status()).toBeNull()
  })
})

describe("BrowserRecordingService.recordAfter", () => {
  it("replays through the step, then records from the page it left under the recording's ids", async () => {
    const { service, events, attached, replays } = harness()
    const status = await service.recordAfter(replayRequest)
    expect(status).toEqual({
      recordingId: "recording-1700000000000",
      workspaceId: WORKSPACE,
      workflowId: WORKFLOW,
      operation: "record-after",
      nodeId: "delete",
    })
    expect(replays).toEqual([{ workspaceId: WORKSPACE, workflowId: WORKFLOW, environmentId: ENVIRONMENT, stop: { afterNodeId: "delete" } }])
    expect(attached[0]?.newStepId()).toBe("browser-1700000000000-1")
    await service.stop()
    expect(events.map((event) => event.kind)).toEqual(["started", "ended"])
    expect(service.status()).toBeNull()
  })

  it("records after a node of another kind", async () => {
    const { service } = harness()
    await expect(service.recordAfter({ ...replayRequest, nodeId: "api" })).resolves.toMatchObject({ operation: "record-after", nodeId: "api" })
    await service.stop()
  })

  it.each([["start"], ["frame"], ["note"]])("refuses %s, which a run never stops after, before replaying anything", async (nodeId) => {
    const { service, replays } = harness()
    await expect(service.recordAfter({ ...replayRequest, nodeId })).rejects.toThrow("Steps can only be recorded after a step that runs.")
    expect(replays).toEqual([])
  })

  it("says the step itself is replayed when the replay fails or opens no page, and mentions language and time zone", async () => {
    const failed = harness({ replay: async () => ({ kind: "failed", runId: "run-1", status: "failed" }) })
    await expect(failed.service.recordAfter(replayRequest)).rejects.toThrow(
      /^The steps up to and including this one did not pass.*fix the step that failed first\..*set the language and time zone in Browser for this workflow and try again\./,
    )
    const blank = harness({ replay: async () => ({ kind: "no-page" }) })
    await expect(blank.service.recordAfter(replayRequest)).rejects.toThrow(/No browser step up to this one opens a page/)
    expect(blank.service.status()).toBeNull()
  })

  it("shares the one slot with recording", async () => {
    const { service } = harness()
    await service.start(request)
    await expect(service.recordAfter(replayRequest)).rejects.toThrow(/already running/)
  })
})

describe("BrowserRecordingService outbox and ack", () => {
  it("C1 keeps steps whose publish failed and resumes them in order while active and after the end", async () => {
    const published: BrowserRecordingEvent[] = []
    let failed = 0
    const { service, started } = harness({
      publish: (event) => {
        if (event.kind === "step" && event.seq >= 3 && event.seq <= 5) {
          failed++
          throw new Error("renderer reloading")
        }
        published.push(event)
      },
    })
    const status = await service.start(request)
    const listener = started[0]?.listener
    for (let index = 1; index <= 5; index++) listener?.step(stepAt(index))
    const expectedSteps = [1, 2, 3, 4, 5].map((index) => ({ seq: index, step: stepAt(index) }))
    expect(service.status()).toEqual({ status, active: true, steps: expectedSteps, lastSeq: 5, acknowledgedStepIds: [] })
    await service.stop()
    expect(failed).toBe(3)
    expect(service.status()).toEqual({ status, active: false, steps: expectedSteps, lastSeq: 5, acknowledgedStepIds: [] })
    expect(published.flatMap((event) => (event.kind === "step" ? [event.seq] : []))).toEqual([1, 2])
    expect(published.at(-1)).toEqual({ kind: "ended", recordingId: RECORDING_ID, workflowId: WORKFLOW, lastSeq: 5 })
  })

  it("C2 settles when the last seq is acknowledged after the end, and frees the slot", async () => {
    const { service, started } = harness()
    await service.start(request)
    const listener = started[0]?.listener
    listener?.step(stepAt(1))
    listener?.step(stepAt(2))
    await service.stop()
    service.ack({ recordingId: RECORDING_ID, seq: 1 })
    expect(service.status()).toMatchObject({ active: false, lastSeq: 2, steps: [{ seq: 2 }] })
    await expect(service.start(request)).rejects.toBeInstanceOf(ConflictError)
    service.ack({ recordingId: RECORDING_ID, seq: 2 })
    expect(service.status()).toBeNull()
    await expect(service.start(request)).resolves.toBeDefined()
  })

  it("C2 an acknowledgement before the end does not settle the recording", async () => {
    const { service, started } = harness()
    await service.start(request)
    const listener = started[0]?.listener
    listener?.step(stepAt(1))
    service.ack({ recordingId: RECORDING_ID, seq: 1 })
    expect(service.status()).toMatchObject({ active: true, lastSeq: 1 })
    listener?.step(stepAt(2))
    await service.stop()
    expect(service.status()).toMatchObject({ active: false, lastSeq: 2 })
    expect(service.status()?.steps.map((entry) => entry.seq)).toEqual([2])
    await expect(service.start(request)).rejects.toBeInstanceOf(ConflictError)
  })

  it("C3 refuses a new operation while the last recording is unsettled", async () => {
    const { service, started, replays, attached } = harness()
    await service.start(request)
    started[0]?.listener.step(stepAt(1))
    await service.stop()
    const conflict = /The steps of the last recording are not saved yet/
    await expect(service.start(request)).rejects.toBeInstanceOf(ConflictError)
    await expect(service.start(request)).rejects.toThrow(conflict)
    await expect(service.rerecord(rerecordRequest())).rejects.toThrow(conflict)
    await expect(service.recordAfter(replayRequest)).rejects.toThrow(conflict)
    await expect(service.repick(replayRequest)).rejects.toThrow(conflict)
    expect(replays).toEqual([])
    expect(attached).toEqual([])
    expect(started).toHaveLength(1)
  })

  it("C3 drops the outbox when its workflow was deleted, and allows a new recording", async () => {
    let deleted = false
    const { service, started } = harness({
      workflows: {
        getByIdInWorkspace: (workflowId, workspaceId) => {
          if (workspaceId !== WORKSPACE) return undefined
          if (workflowId === OTHER_WORKFLOW) return { nodes: [] }
          if (workflowId === WORKFLOW && !deleted) return { nodes: WORKFLOW_NODES }
          return undefined
        },
      },
    })
    await service.start(request)
    started[0]?.listener.step(stepAt(1))
    await service.stop()
    expect(service.status()).toMatchObject({ active: false, lastSeq: 1 })
    deleted = true
    await expect(service.start({ ...request, workflowId: OTHER_WORKFLOW })).resolves.toMatchObject({
      workflowId: OTHER_WORKFLOW,
      operation: "record",
    })
    expect(service.status()).toMatchObject({
      status: { workflowId: OTHER_WORKFLOW, operation: "record" },
      active: true,
      steps: [],
      lastSeq: 0,
    })
  })

  it("C4 validates acknowledgements, leaves the outbox unchanged on error, and ignores a lower seq", async () => {
    const { service, started } = harness()
    const status = await service.start(request)
    const listener = started[0]?.listener
    listener?.step(stepAt(1))
    listener?.step(stepAt(2))
    listener?.step(stepAt(3))
    await service.stop()
    const expectedSteps = [1, 2, 3].map((index) => ({ seq: index, step: stepAt(index) }))
    for (const bad of [
      { recordingId: "recording-other", seq: 1 },
      { recordingId: RECORDING_ID, seq: 4 },
      { recordingId: RECORDING_ID, seq: -1 },
      { recordingId: RECORDING_ID, seq: 1.5 },
    ]) {
      expect(() => service.ack(bad)).toThrow(ValidationError)
      expect(service.status()).toEqual({ status, active: false, steps: expectedSteps, lastSeq: 3, acknowledgedStepIds: [] })
    }
    service.ack({ recordingId: RECORDING_ID, seq: 2 })
    expect(service.status()?.steps.map((entry) => entry.seq)).toEqual([3])
    service.ack({ recordingId: RECORDING_ID, seq: 1 })
    expect(service.status()?.steps.map((entry) => entry.seq)).toEqual([3])
    service.ack({ recordingId: RECORDING_ID, seq: 3 })
    expect(service.status()).toBeNull()
  })

  it("C5 drops a held step when the start fails, leaving no outbox", async () => {
    const { service, events } = harness({
      record: async (options) => {
        options.listener.step(stepAt(1))
        options.listener.warning("popup")
        options.listener.ended()
        throw new Error("Browser step: the start page could not be opened: net::ERR_CONNECTION_REFUSED")
      },
    })
    await expect(service.start(request)).rejects.toThrow(/could not start: the start page could not be opened/)
    expect(events).toEqual([])
    expect(service.status()).toBeNull()
  })

  it("C6 ends normally and keeps every step when publish throws for every event", async () => {
    const { service, started } = harness({
      publish: () => {
        throw new Error("window is gone")
      },
    })
    const status = await service.start(request)
    const listener = started[0]?.listener
    expect(() => {
      listener?.step(stepAt(1))
    }).not.toThrow()
    expect(() => {
      listener?.warning("popup")
    }).not.toThrow()
    expect(() => {
      listener?.step(stepAt(2))
    }).not.toThrow()
    await expect(service.stop()).resolves.toBeUndefined()
    expect(service.status()).toEqual({
      status,
      active: false,
      lastSeq: 2,
      steps: [1, 2].map((index) => ({ seq: index, step: stepAt(index) })),
      acknowledgedStepIds: [],
    })
  })

  it.each([
    ["delivery-unproven", "delivery-unproven-gap"],
    ["input-before-recorder", "input-before-recorder-gap"],
  ])("C7 refuses to re-pick a %s gap, which has no element, and replays nothing", async (_reason, nodeId) => {
    const { service, replays } = harness()
    await expect(service.repick({ ...replayRequest, nodeId })).rejects.toThrow(/nothing to re-pick/)
    expect(replays).toEqual([])
    expect(service.status()).toBeNull()
  })
})

function deliveryUnprovenGap(stepId: string): RecordedBrowserStep {
  return { stepId, config: { action: "needs-review", reason: "delivery-unproven" } }
}

const databases: InitializedDatabase[] = []

afterEach(() => {
  vi.useRealTimers()
  for (const database of databases.splice(0)) database.close()
})

function outboxHarness(overrides: Partial<BrowserRecordingDeps> = {}): Harness & {
  readonly db: InitializedDatabase
  readonly outbox: RecordingOutboxRepository
} {
  const db = initDatabase({ databasePath: ":memory:" })
  databases.push(db)
  const outbox = new RecordingOutboxRepository(db.kvStore)
  return { ...harness({ outbox, ...overrides }), db, outbox }
}

function outboxRow(db: InitializedDatabase): string | undefined {
  return db.kvStore.get<{ value: string }>("SELECT value FROM app_settings WHERE key = ?", [RECORDING_OUTBOX_KEY])?.value
}

async function shutdownAfterBudget(service: BrowserRecordingService): Promise<void> {
  vi.useFakeTimers()
  try {
    const shuttingDown = service.shutdown()
    await vi.advanceTimersByTimeAsync(QUIT_ACK_BUDGET_MS)
    await shuttingDown
  } finally {
    vi.useRealTimers()
  }
}

describe("BrowserRecordingService deleted workflow recovery", () => {
  it("C8 returns null for an idle unacknowledged recording whose workflow was deleted, clears it, and frees a new claim", async () => {
    let deleted = false
    let lookups = 0
    const { service, started, outbox, db } = outboxHarness({
      workflows: {
        getByIdInWorkspace: (workflowId, workspaceId) => {
          if (workspaceId !== WORKSPACE) return undefined
          if (workflowId === WORKFLOW) {
            lookups++
            return deleted ? undefined : { nodes: WORKFLOW_NODES }
          }
          if (workflowId === OTHER_WORKFLOW) return { nodes: [] }
          return undefined
        },
      },
    })
    await service.start(request)
    started[0]?.listener.step(stepAt(1))
    await service.stop()
    expect(service.status()).toEqual({
      status: { recordingId: RECORDING_ID, workspaceId: WORKSPACE, workflowId: WORKFLOW, operation: "record", anchorId: "start" },
      active: false,
      steps: [{ seq: 1, step: stepAt(1) }],
      lastSeq: 1,
      acknowledgedStepIds: [],
    })
    const beforeDelete = lookups
    deleted = true
    expect(service.status()).toBeNull()
    expect(lookups).toBe(beforeDelete + 1)
    expect(outbox.load()).toBeUndefined()
    expect(outboxRow(db)).toBeUndefined()
    expect(service.status()).toBeNull()
    expect(lookups).toBe(beforeDelete + 1)
    await expect(service.start({ ...request, workflowId: OTHER_WORKFLOW })).resolves.toMatchObject({
      workflowId: OTHER_WORKFLOW,
      operation: "record",
    })
    expect(lookups).toBe(beforeDelete + 1)
  })

  it("C9 clears a restored outbox whose workflow was deleted before launch, in memory and in the store", async () => {
    const previous = outboxHarness()
    await previous.service.start(request)
    previous.started[0]?.listener.step(stepAt(1))
    await shutdownAfterBudget(previous.service)
    expect(outboxRow(previous.db)).toBeDefined()

    const restored = harness({
      outbox: previous.outbox,
      workflows: {
        getByIdInWorkspace: (workflowId, workspaceId) =>
          workspaceId === WORKSPACE && workflowId === OTHER_WORKFLOW ? { nodes: [] } : undefined,
      },
    })
    expect(restored.service.status()).toBeNull()
    expect(previous.outbox.load()).toBeUndefined()
    expect(outboxRow(previous.db)).toBeUndefined()
    await expect(restored.service.start({ ...request, workflowId: OTHER_WORKFLOW })).resolves.toMatchObject({
      workflowId: OTHER_WORKFLOW,
      operation: "record",
    })
  })

  it("C10 does not abandon an active recording when its workflow is deleted, then drops it once idle", async () => {
    let deleted = false
    const { service, started, outbox, db } = outboxHarness({
      workflows: {
        getByIdInWorkspace: (workflowId, workspaceId) => {
          if (workspaceId !== WORKSPACE) return undefined
          if (workflowId === WORKFLOW) return deleted ? undefined : { nodes: WORKFLOW_NODES }
          if (workflowId === OTHER_WORKFLOW) return { nodes: [] }
          return undefined
        },
      },
    })
    const status = await service.start(request)
    started[0]?.listener.step(stepAt(1))
    deleted = true
    const active = { status, active: true, steps: [{ seq: 1, step: stepAt(1) }], lastSeq: 1, acknowledgedStepIds: [] }
    expect(service.status()).toEqual(active)
    await expect(service.start({ ...request, workflowId: OTHER_WORKFLOW })).rejects.toBeInstanceOf(ConflictError)
    expect(service.status()).toEqual(active)
    await service.stop()
    expect(service.status()).toBeNull()
    expect(outbox.load()).toBeUndefined()
    expect(outboxRow(db)).toBeUndefined()
    await expect(service.start({ ...request, workflowId: OTHER_WORKFLOW })).resolves.toMatchObject({
      workflowId: OTHER_WORKFLOW,
      operation: "record",
    })
  })

  it("C11 keeps the outbox when the workflow lookup fails transiently", async () => {
    const db = initDatabase({ databasePath: ":memory:" })
    databases.push(db)
    const outbox = new RecordingOutboxRepository(db.kvStore)
    const status: BrowserRecordingStatus = {
      recordingId: RECORDING_ID,
      workspaceId: WORKSPACE,
      workflowId: WORKFLOW,
      operation: "record",
      anchorId: "start",
    }
    outbox.save({ status, steps: [{ seq: 1, step: stepAt(1) }], lastSeq: 1, acknowledgedStepIds: [] })
    let failing = true
    const { service } = harness({
      outbox,
      workflows: {
        getByIdInWorkspace: (workflowId, workspaceId) => {
          if (workflowId !== WORKFLOW || workspaceId !== WORKSPACE) return undefined
          if (failing) throw new Error("workflow store is busy")
          return { nodes: WORKFLOW_NODES }
        },
      },
    })
    const expected = { status, active: false, steps: [{ seq: 1, step: stepAt(1) }], lastSeq: 1, acknowledgedStepIds: [] }
    expect(service.status()).toEqual(expected)
    expect(outbox.load()).toBeDefined()
    expect(outboxRow(db)).toBeDefined()
    await expect(service.start(request)).rejects.toBeInstanceOf(ConflictError)
    expect(outboxRow(db)).toBeDefined()
    failing = false
    expect(service.status()).toEqual(expected)
    expect(outboxRow(db)).toBeDefined()
  })

  it("C12 does not access the workflow or persisted outbox for status after shutdown", async () => {
    const { service, started, outbox, db } = outboxHarness()
    const status = await service.start(request)
    started[0]?.listener.step(stepAt(1))
    await shutdownAfterBudget(service)
    const persisted = outboxRow(db)
    expect(persisted).toBeDefined()
    const expected = { status, active: false, steps: [{ seq: 1, step: stepAt(1) }], lastSeq: 1, acknowledgedStepIds: [] }
    const deleteSpy = vi.spyOn(outbox, "delete")
    expect(service.status()).toEqual(expected)
    expect(deleteSpy).not.toHaveBeenCalled()
    expect(outboxRow(db)).toBe(persisted)
    db.close()
    databases.splice(databases.indexOf(db), 1)
    expect(() => service.status()).not.toThrow()
    expect(service.status()).toEqual(expected)
    expect(() => service.ack({ recordingId: RECORDING_ID, seq: 1 })).not.toThrow()
    expect(deleteSpy).not.toHaveBeenCalled()
  })
})

describe("BrowserRecordingService discard", () => {
  it("C13 discards an unsettled restored outbox, deleting its row and allowing a new start", async () => {
    const previous = outboxHarness()
    await previous.service.start(request)
    previous.started[0]?.listener.step(stepAt(1))
    await shutdownAfterBudget(previous.service)
    expect(outboxRow(previous.db)).toBeDefined()

    const restored = harness({ outbox: previous.outbox })
    expect(restored.service.status()).toMatchObject({ active: false, lastSeq: 1 })
    restored.service.discard({ workspaceId: WORKSPACE, workflowId: WORKFLOW })
    expect(restored.service.status()).toBeNull()
    expect(previous.outbox.load()).toBeUndefined()
    expect(outboxRow(previous.db)).toBeUndefined()
    // The restored recording was already ended; clearing its outbox adds no second ended.
    expect(restored.events).toEqual([])
    await expect(restored.service.start(request)).resolves.toMatchObject({
      recordingId: RECORDING_ID,
      workflowId: WORKFLOW,
    })
  })

  it("C14 validates discard input and ignores unknown workflows or workspaces", async () => {
    const { service, events } = outboxHarness()
    for (const input of [
      null,
      {},
      { workspaceId: WORKSPACE },
      { workspaceId: WORKSPACE, workflowId: WORKFLOW, extra: true },
      { workspaceId: "", workflowId: WORKFLOW },
    ]) {
      expect(() => service.discard(input)).toThrow(ValidationError)
    }
    expect(() => service.discard({ workspaceId: WORKSPACE, workflowId: OTHER_WORKFLOW })).not.toThrow()
    expect(() => service.discard({ workspaceId: "ws-other", workflowId: WORKFLOW })).not.toThrow()
    expect(service.status()).toBeNull()
    expect(events).toEqual([])
  })

  it.each([
    ["workspace", { workspaceId: "ws-other", workflowId: WORKFLOW }],
    ["workflow", { workspaceId: WORKSPACE, workflowId: OTHER_WORKFLOW }],
  ] as const)("C15 leaves an unsettled outbox and its row untouched for a wrong %s", async (_what, wrong) => {
    const previous = outboxHarness()
    await previous.service.start(request)
    previous.started[0]?.listener.step(stepAt(1))
    await shutdownAfterBudget(previous.service)
    const persisted = outboxRow(previous.db)
    const restored = harness({ outbox: previous.outbox })
    restored.service.discard(wrong)
    expect(restored.service.status()).toMatchObject({
      status: { workflowId: WORKFLOW },
      active: false,
      lastSeq: 1,
    })
    expect(previous.outbox.load()).toBeDefined()
    expect(outboxRow(previous.db)).toBe(persisted)
    expect(restored.events).toEqual([])
  })

  it("C16 ignores a discard for another workspace or workflow during an active recording", async () => {
    let stopCalls = 0
    let recordCalls = 0
    const { service, events } = outboxHarness({
      record: async (options) => {
        recordCalls++
        options.listener.step(stepAt(1))
        return {
          stop: async () => {
            stopCalls++
            options.listener.ended()
          },
        }
      },
    })
    const status = await service.start(request)
    service.discard({ workspaceId: "ws-other", workflowId: WORKFLOW })
    service.discard({ workspaceId: WORKSPACE, workflowId: OTHER_WORKFLOW })
    expect(service.status()).toEqual({
      status,
      active: true,
      steps: [{ seq: 1, step: stepAt(1) }],
      lastSeq: 1,
      acknowledgedStepIds: [],
    })
    expect(stopCalls).toBe(0)
    expect(events.map((event) => event.kind)).toEqual(["started", "step"])
    await service.stop()
    expect(stopCalls).toBe(1)
    expect(recordCalls).toBe(1)
  })

  it("C17 discards an active recording during a hanging stop, suppresses late events, and persists no gap or outbox", async () => {
    let listener: RecordingListener | undefined
    let stopCalls = 0
    const { service, started, events, outbox, db } = outboxHarness({
      record: async (options) => {
        listener = options.listener
        return {
          stop: () => {
            stopCalls++
            return new Promise<void>(() => undefined)
          },
        }
      },
    })
    await service.start(request)
    started[0]?.listener.step(stepAt(1))
    const before = events.length
    service.discard({ workspaceId: WORKSPACE, workflowId: WORKFLOW })
    expect(stopCalls).toBe(1)
    expect(service.status()).toBeNull()
    listener?.step(stepAt(2))
    listener?.warning("late warning")
    listener?.ended()
    const ended = { kind: "ended", recordingId: RECORDING_ID, workflowId: WORKFLOW, lastSeq: 0 }
    expect(events.slice(before)).toEqual([ended])
    await shutdownAfterBudget(service)
    expect(service.status()).toBeNull()
    expect(outbox.load()).toBeUndefined()
    expect(outboxRow(db)).toBeUndefined()
    expect(events.slice(before)).toEqual([ended])
    expect(stopCalls).toBe(1)
  })

  it("C18 discards an active recording before any step and shutdown adds no gap", async () => {
    const { service, events, outbox, db } = outboxHarness({
      record: async () => ({ stop: async () => undefined }),
    })
    await service.start(request)
    service.discard({ workspaceId: WORKSPACE, workflowId: WORKFLOW })
    await shutdownAfterBudget(service)
    expect(outbox.load()).toBeUndefined()
    expect(outboxRow(db)).toBeUndefined()
    expect(service.status()).toBeNull()
    expect(events.map((event) => event.kind)).toEqual(["started", "ended"])
    expect(events.at(-1)).toEqual({ kind: "ended", recordingId: RECORDING_ID, workflowId: WORKFLOW, lastSeq: 0 })
  })

  it("C19 allows a new recording into the same workflow after discard and suppresses the old recorder's late events", async () => {
    const listeners: RecordingListener[] = []
    const { service, events } = outboxHarness({
      record: async (options) => {
        listeners.push(options.listener)
        return { stop: async () => undefined }
      },
    })
    await service.start(request)
    service.discard({ workspaceId: WORKSPACE, workflowId: WORKFLOW })
    await expect(service.start(request)).resolves.toMatchObject({ recordingId: RECORDING_ID, workflowId: WORKFLOW })
    expect(service.status()).toMatchObject({ status: { recordingId: RECORDING_ID }, active: true, steps: [], lastSeq: 0 })
    const before = events.length
    listeners[0]?.step(stepAt(1))
    expect(events.slice(before)).toEqual([])
    listeners[1]?.step(stepAt(2))
    expect(events.slice(before)).toEqual([
      { kind: "step", recordingId: RECORDING_ID, workflowId: WORKFLOW, seq: 1, step: stepAt(2) },
    ])
  })

  it("C20 discards during a replay, cancelling it without starting a recorder", async () => {
    const calls: ReplayRequest[] = []
    const { service, events, attached } = harness({
      replay: (replayRequest, signal) => {
        calls.push(replayRequest)
        return replayUntilStopped(replayRequest, signal)
      },
    })
    const rerecording = service.rerecord(rerecordRequest())
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(service.status()).toMatchObject({ active: true, status: { operation: "rerecord", nodeId: "delete" } })
    service.discard({ workspaceId: WORKSPACE, workflowId: WORKFLOW })
    await expect(rerecording).resolves.toBeNull()
    expect(calls).toEqual([
      { workspaceId: WORKSPACE, workflowId: WORKFLOW, environmentId: ENVIRONMENT, stop: { beforeNodeId: "delete" } },
    ])
    expect(attached).toEqual([])
    expect(events).toEqual([{ kind: "ended", recordingId: RECORDING_ID, workflowId: WORKFLOW, lastSeq: 0 }])
    expect(service.status()).toBeNull()
  })

  it("C21 discards during a re-record attach, suppressing held steps and stopping the new recorder", async () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => (release = resolve))
    let listener: RecordingListener | undefined
    let stopCalls = 0
    const { service, events } = harness({
      attach: async (_page, options) => {
        listener = options.listener
        options.listener.step(stepAt(1))
        await gate
        return {
          stop: async () => {
            stopCalls++
          },
        }
      },
    })
    const rerecording = service.rerecord(rerecordRequest())
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(listener).toBeDefined()
    service.discard({ workspaceId: WORKSPACE, workflowId: WORKFLOW })
    release()
    await expect(rerecording).resolves.toBeNull()
    expect(stopCalls).toBe(1)
    expect(events).toEqual([{ kind: "ended", recordingId: RECORDING_ID, workflowId: WORKFLOW, lastSeq: 0 }])
    expect(service.status()).toBeNull()
  })

  it("C23 discards a start still opening and suppresses its held events once the recorder returns", async () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => (release = resolve))
    let listener: RecordingListener | undefined
    let stopCalls = 0
    const { service, events, outbox, db } = outboxHarness({
      record: async (options) => {
        listener = options.listener
        options.listener.step(stepAt(1))
        await gate
        return {
          stop: async () => {
            stopCalls++
          },
        }
      },
    })
    const starting = service.start(request)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(listener).toBeDefined()
    service.discard({ workspaceId: WORKSPACE, workflowId: WORKFLOW })
    expect(service.status()).toBeNull()
    release()
    await expect(starting).resolves.toMatchObject({ workflowId: WORKFLOW })
    expect(stopCalls).toBe(1)
    expect(service.status()).toBeNull()
    expect(outbox.load()).toBeUndefined()
    expect(outboxRow(db)).toBeUndefined()
    expect(events).toEqual([{ kind: "ended", recordingId: RECORDING_ID, workflowId: WORKFLOW, lastSeq: 0 }])
  })

  it("C24 discards an ended unsettled outbox in the same session without a second ended or late steps", async () => {
    const { service, started, events, outbox, db } = outboxHarness()
    await service.start(request)
    const listener = started[0]?.listener
    listener?.step(stepAt(1))
    await service.stop()
    const originalEnded = events.filter((event) => event.kind === "ended")
    expect(originalEnded).toEqual([{ kind: "ended", recordingId: RECORDING_ID, workflowId: WORKFLOW, lastSeq: 1 }])
    const before = events.length
    service.discard({ workspaceId: WORKSPACE, workflowId: WORKFLOW })
    listener?.step(stepAt(2))
    listener?.warning("late warning")
    listener?.ended()
    expect(service.status()).toBeNull()
    expect(outbox.load()).toBeUndefined()
    expect(outboxRow(db)).toBeUndefined()
    expect(events).toHaveLength(before)
    expect(events.filter((event) => event.kind === "ended")).toEqual(originalEnded)
    await expect(service.start(request)).resolves.toMatchObject({ workflowId: WORKFLOW, operation: "record" })
  })

  it("C26 discards after shutdown without touching the workflow or persisted outbox", async () => {
    const { service, started, outbox, db } = outboxHarness()
    const status = await service.start(request)
    started[0]?.listener.step(stepAt(1))
    await shutdownAfterBudget(service)
    const persisted = outboxRow(db)
    expect(persisted).toBeDefined()
    const deleteSpy = vi.spyOn(outbox, "delete")
    service.discard({ workspaceId: WORKSPACE, workflowId: WORKFLOW })
    expect(deleteSpy).not.toHaveBeenCalled()
    expect(outboxRow(db)).toBe(persisted)
    expect(service.status()).toMatchObject({ status, active: false, lastSeq: 1 })
    db.close()
    databases.splice(databases.indexOf(db), 1)
    expect(() => service.discard({ workspaceId: WORKSPACE, workflowId: WORKFLOW })).not.toThrow()
    expect(deleteSpy).not.toHaveBeenCalled()
  })

  it("C27 discards during the initial values read before launching a recorder", async () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => (release = resolve))
    let recordCalls = 0
    const { service, events, outbox, db } = outboxHarness({
      secrets: {
        list: async () => {
          await gate
          return []
        },
        resolvePlaintext: async () => ({ plaintext: null }),
      },
      record: async () => {
        recordCalls++
        return { stop: async () => undefined }
      },
    })
    const starting = service.start(request)
    await new Promise((resolve) => setTimeout(resolve, 0))
    service.discard({ workspaceId: WORKSPACE, workflowId: WORKFLOW })
    expect(events).toEqual([{ kind: "ended", recordingId: RECORDING_ID, workflowId: WORKFLOW, lastSeq: 0 }])
    release()
    await expect(starting).resolves.toMatchObject({ recordingId: RECORDING_ID, workflowId: WORKFLOW })
    expect(recordCalls).toBe(0)
    expect(service.status()).toBeNull()
    expect(outbox.load()).toBeUndefined()
    expect(outboxRow(db)).toBeUndefined()
  })

  it("C25 closes a replay page that resolves after a discard", async () => {
    let resolveReplay: (outcome: ReplayOutcome) => void = () => undefined
    let pageClosed = 0
    const { service, events, attached } = harness({
      replay: () =>
        new Promise<ReplayOutcome>((resolve) => {
          resolveReplay = resolve
        }),
    })
    const rerecording = service.rerecord(rerecordRequest())
    await new Promise((resolve) => setTimeout(resolve, 0))
    service.discard({ workspaceId: WORKSPACE, workflowId: WORKFLOW })
    resolveReplay({
      kind: "page",
      page: REPLAYED_PAGE,
      close: async () => {
        pageClosed++
      },
    })
    await expect(rerecording).resolves.toBeNull()
    expect(pageClosed).toBe(1)
    expect(attached).toEqual([])
    expect(events).toEqual([{ kind: "ended", recordingId: RECORDING_ID, workflowId: WORKFLOW, lastSeq: 0 }])
    expect(service.status()).toBeNull()
  })

  const failingStops: ReadonlyArray<readonly [string, () => Promise<void>]> = [
    ["rejects", () => Promise.reject(new Error("stop failed"))],
    [
      "throws",
      () => {
        throw new Error("stop failed")
      },
    ],
  ]
  it.each(failingStops)("C22 discards safely when the active recorder's stop %s", async (_kind, stop) => {
    const { service, events } = outboxHarness({
      record: async () => ({ stop }),
    })
    await service.start(request)
    expect(() => service.discard({ workspaceId: WORKSPACE, workflowId: WORKFLOW })).not.toThrow()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(service.status()).toBeNull()
    expect(events.map((event) => event.kind)).toEqual(["started", "ended"])
    expect(events.at(-1)).toEqual({ kind: "ended", recordingId: RECORDING_ID, workflowId: WORKFLOW, lastSeq: 0 })
  })
})

describe("BrowserRecordingService quit durability", () => {
  it("E1 persists an unsettled outbox at shutdown; a new instance restores it and an acknowledgement deletes it", async () => {
    const { service, started, outbox, db } = outboxHarness()
    const status = await service.start(request)
    started[0]?.listener.step(stepAt(1))

    await shutdownAfterBudget(service)

    const saved = {
      status,
      steps: [{ seq: 1, step: stepAt(1) }],
      lastSeq: 1,
      acknowledgedStepIds: [],
    }
    expect(outbox.load()).toEqual(saved)
    expect(outboxRow(db)).toBeDefined()

    const restored = harness({ outbox }).service
    expect(restored.status()).toEqual({ status, active: false, steps: [{ seq: 1, step: stepAt(1) }], lastSeq: 1, acknowledgedStepIds: [] })
    restored.ack({ recordingId: RECORDING_ID, seq: 1 })
    expect(restored.status()).toBeNull()
    expect(outbox.load()).toBeUndefined()
    expect(outboxRow(db)).toBeUndefined()
  })

  it("E2 persists nothing when the last step is acknowledged within the quit budget", async () => {
    const { service, started, outbox } = outboxHarness()
    const status = await service.start(request)
    started[0]?.listener.step(stepAt(1))

    let finished = false
    const shuttingDown = service.shutdown().then(() => {
      finished = true
    })
    await Promise.resolve()
    await Promise.resolve()
    expect(finished).toBe(false)
    service.ack({ recordingId: status.recordingId, seq: 1 })
    await shuttingDown
    expect(outbox.load()).toBeUndefined()
    expect(service.status()).toBeNull()
  })

  it.each([
    ["corrupt JSON", "{not json"],
    [
      "an invalid snapshot",
      JSON.stringify({
        status: { recordingId: "recording-1", workspaceId: WORKSPACE, workflowId: WORKFLOW, operation: "record" },
        steps: [],
        lastSeq: 1,
      }),
    ],
  ])("E3 drops a %s row at construction and never crashes startup", (_what, raw) => {
    const db = initDatabase({ databasePath: ":memory:" })
    databases.push(db)
    const outbox = new RecordingOutboxRepository(db.kvStore)
    db.kvStore.set("INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)", [RECORDING_OUTBOX_KEY, raw])
    const { service } = harness({ outbox })
    expect(service.status()).toBeNull()
    expect(outboxRow(db)).toBeUndefined()
  })

  it("E4 bounds shutdown when the recording's stop never resolves, and persists its steps followed by one delivery-unproven gap", async () => {
    let listener: RecordingListener | undefined
    const { service, outbox } = outboxHarness({
      record: async (options) => {
        listener = options.listener
        return { stop: () => new Promise<void>(() => undefined) }
      },
    })
    const status = await service.start(request)
    listener?.step(stepAt(1))

    await shutdownAfterBudget(service)

    expect(outbox.load()).toEqual({
      status,
      steps: [
        { seq: 1, step: stepAt(1) },
        { seq: 2, step: deliveryUnprovenGap("browser-1700000000000-2") },
      ],
      lastSeq: 2,
      acknowledgedStepIds: [],
    })
  })

  it("E6 adds no delivery-unproven gap when the recording's stop finishes within the budget", async () => {
    const { service, started, outbox } = outboxHarness()
    const status = await service.start(request)
    started[0]?.listener.step(stepAt(1))

    await shutdownAfterBudget(service)

    expect(outbox.load()).toEqual({
      status,
      steps: [{ seq: 1, step: stepAt(1) }],
      lastSeq: 1,
      acknowledgedStepIds: [],
    })
  })

  it("E7 creates and persists an outbox with one delivery-unproven gap when an active recording has no steps yet and its stop does not finish", async () => {
    const { service, outbox } = outboxHarness({
      record: async () => ({ stop: () => new Promise<void>(() => undefined) }),
    })
    const status = await service.start(request)

    await shutdownAfterBudget(service)

    expect(outbox.load()).toEqual({
      status,
      steps: [{ seq: 1, step: deliveryUnprovenGap("browser-1700000000000-1") }],
      lastSeq: 1,
      acknowledgedStepIds: [],
    })
  })

  it("E8 ignores recording events published after shutdown, including after the database closes", async () => {
    let listener: RecordingListener | undefined
    const { service, db, events } = outboxHarness({
      record: async (options) => {
        listener = options.listener
        return { stop: () => new Promise<void>(() => undefined) }
      },
    })
    await service.start(request)
    await shutdownAfterBudget(service)

    const persisted = outboxRow(db)
    expect(persisted).toBeDefined()
    const published = events.length
    listener?.step(stepAt(1))
    listener?.warning("late warning")
    listener?.ended()
    expect(events).toHaveLength(published)
    expect(outboxRow(db)).toBe(persisted)

    db.close()
    databases.splice(databases.indexOf(db), 1)
    expect(() => {
      listener?.step(stepAt(2))
      listener?.warning("still late")
      listener?.ended()
    }).not.toThrow()
  })

  it("E9 does not add a second delivery-unproven gap when the outbox already ends with one", async () => {
    let listener: RecordingListener | undefined
    const { service, outbox } = outboxHarness({
      record: async (options) => {
        listener = options.listener
        return { stop: () => new Promise<void>(() => undefined) }
      },
    })
    const status = await service.start(request)
    listener?.step(deliveryUnprovenGap("browser-1700000000000-1"))

    await shutdownAfterBudget(service)

    expect(outbox.load()).toEqual({
      status,
      steps: [{ seq: 1, step: deliveryUnprovenGap("browser-1700000000000-1") }],
      lastSeq: 1,
      acknowledgedStepIds: [],
    })
  })

  it("E5 persists only template step configs: no warnings, raw events, extra properties or secret values", async () => {
    const { service, started, outbox, db } = outboxHarness()
    const status = await service.start(request)
    const marker = "M0PWLEAK73xzq"
    const warningMarker = "M0WARN73xzq"
    const fill: RecordedBrowserStep = {
      stepId: "browser-1700000000000-1",
      config: { action: "fill", locator: DELETE_BUTTON, value: marker },
    }
    const secretFill: RecordedBrowserStep = {
      stepId: "browser-1700000000000-2",
      config: { action: "fill", locator: DELETE_BUTTON, value: "{{secrets.TEST_PASSWORD}}" },
    }
    const listener = started[0]?.listener
    listener?.step(fill)
    listener?.warning(`a warning mentioning ${warningMarker}`)
    listener?.step(secretFill)

    await shutdownAfterBudget(service)

    expect(outbox.load()).toEqual({
      status,
      steps: [
        { seq: 1, step: fill },
        { seq: 2, step: secretFill },
      ],
      lastSeq: 2,
      acknowledgedStepIds: [],
    })
    const raw = outboxRow(db)
    expect(raw).toContain(marker)
    expect(raw).not.toContain(warningMarker)
    expect(raw).not.toContain("fixture-pass-2468")
    expect(raw).not.toContain("warning")
    expect(raw).not.toContain("event")
    const parsed = JSON.parse(raw ?? "{}") as {
      steps?: Array<{ step?: { config?: Record<string, unknown> } }>
    }
    expect(Object.keys(parsed).sort()).toEqual(["acknowledgedStepIds", "lastSeq", "status", "steps"])
    for (const entry of parsed.steps ?? []) {
      expect(Object.keys(entry.step?.config ?? {}).sort()).toEqual(["action", "locator", "value"])
    }
  })
})

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
  let resolve: (value: T) => void = () => undefined
  let reject: (error: unknown) => void = () => undefined
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function flush(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

async function waitFor(reached: () => boolean): Promise<void> {
  for (let turn = 0; turn < 100; turn++) {
    if (reached()) return
    await Promise.resolve()
  }
  throw new Error("The expected deferred operation was not reached.")
}

describe("BrowserRecordingService M2.4 startup lifecycle", () => {
  it("S1 publishes started once with no steps, after installing stop and before the start returns", async () => {
    const seen: Array<{ kind: string; active: boolean; stopped: number }> = []
    let stopCalls = 0
    let recordOptions: NewRecordingOptions | undefined
    const events: BrowserRecordingEvent[] = []
    const { service } = harness({
      publish: (event) => {
        events.push(event)
        if (event.kind === "started") {
          seen.push({ kind: event.kind, active: service.status()?.active === true, stopped: stopCalls })
        }
      },
      record: async (options) => {
        recordOptions = options
        return {
          stop: async () => {
            stopCalls++
            options.listener.ended()
          },
        }
      },
    })
    const status = await service.start(request)
    expect(recordOptions?.signal).toBeInstanceOf(AbortSignal)
    expect(events).toEqual([{ kind: "started", recordingId: RECORDING_ID, workflowId: WORKFLOW, status }])
    expect(seen).toEqual([{ kind: "started", active: true, stopped: 0 }])
    expect(service.status()).toEqual({ status, active: true, steps: [], lastSeq: 0, acknowledgedStepIds: [] })
    await service.stop()
    expect(events.map((event) => event.kind)).toEqual(["started", "ended"])
    expect(stopCalls).toBe(1)
  })

  it("S2 holds steps, updates, warnings and an end until started, then delivers them in order once", async () => {
    const gate = deferred<{ stop: () => Promise<void> }>()
    let options: NewRecordingOptions | undefined
    const serviceHarness = outboxHarness({
      record: (input) => {
        options = input
        return gate.promise
      },
    })
    const { service, events } = serviceHarness
    const starting = service.start(request)
    await waitFor(() => options !== undefined)
    expect(service.status()).toBeNull()
    const step = { stepId: "browser-1700000000000-1", config: { action: "navigate" as const, url: "https://x.test/1" } }
    const updated = { stepId: step.stepId, config: { action: "navigate" as const, url: "https://x.test/2" } }
    options?.listener.step(step)
    options?.listener.warning("popup")
    options?.listener.step(updated)
    options?.listener.step(stepAt(2))
    options?.listener.ended()
    // Receipt of the end while opening does not publish it or release the held output.
    expect(events).toEqual([])
    expect(service.status()).toBeNull()
    gate.resolve({ stop: async () => undefined })
    const status = await starting
    expect(events.map((event) => event.kind)).toEqual(["started", "step", "warning", "step", "step", "ended"])
    expect(events[0]).toEqual({ kind: "started", recordingId: RECORDING_ID, workflowId: WORKFLOW, status })
    expect(events.at(-1)).toEqual({ kind: "ended", recordingId: RECORDING_ID, workflowId: WORKFLOW, lastSeq: 3 })
    // Terminal receipt is idempotent and suppresses all later output.
    options?.listener.ended()
    options?.listener.step(stepAt(4))
    options?.listener.warning("late")
    expect(events).toHaveLength(6)
    expect(service.status()).toEqual({
      status,
      active: false,
      steps: [
        { seq: 2, step: updated },
        { seq: 3, step: stepAt(2) },
      ],
      // `step` and `updated` share an id, so the later seq replaces the first-arrival slot while keeping its position.
      lastSeq: 3,
      acknowledgedStepIds: [],
    })
  })

  it("S3 re-record and record-after publish started only, in order, including a held end; replayed stays for re-pick", async () => {
    const gate = deferred<{ stop: () => Promise<void> }>()
    let attachedOptions: RecordingOptions | undefined
    const { service, events } = harness({
      attach: (_page, options) => {
        attachedOptions = options
        options.listener.step(stepAt(1))
        options.listener.ended()
        return gate.promise
      },
    })
    const rerecording = service.rerecord(rerecordRequest())
    await waitFor(() => attachedOptions !== undefined)
    expect(service.status()?.active).toBe(true)
    const endedBeforeRelease = events.length
    // A held end must not clear the active slot before activation.
    expect(service.status()).toMatchObject({ status: { operation: "rerecord", nodeId: "delete" }, active: true })
    gate.resolve({ stop: async () => undefined })
    const status = await rerecording
    expect(status).toBeNull()
    expect(events.map((event) => event.kind)).toEqual(["started", "step", "ended"])
    expect(events[0]).toEqual({
      kind: "started",
      recordingId: RECORDING_ID,
      workflowId: WORKFLOW,
      status: {
        recordingId: RECORDING_ID,
        workspaceId: WORKSPACE,
        workflowId: WORKFLOW,
        operation: "rerecord",
        nodeId: "delete",
        rerecordScope: scopeFor("delete"),
      },
    })
    expect(attachedOptions?.signal).toBeInstanceOf(AbortSignal)
    expect(endedBeforeRelease).toBe(0)
    expect(service.status()).toEqual({
      status: {
        recordingId: RECORDING_ID,
        workspaceId: WORKSPACE,
        workflowId: WORKFLOW,
        operation: "rerecord",
        nodeId: "delete",
        rerecordScope: scopeFor("delete"),
      },
      active: false,
      steps: [{ seq: 1, step: stepAt(1) }],
      lastSeq: 1,
      acknowledgedStepIds: [],
    })

    const after = harness()
    await after.service.recordAfter(replayRequest)
    await after.service.stop()
    expect(after.events.map((event) => event.kind)).toEqual(["started", "ended"])
    const repick = harness()
    await repick.service.repick(replayRequest)
    expect(repick.events.map((event) => event.kind)).toEqual(["replayed", "picked", "ended"])
  })

  it("S4 a failed ordinary start with held output publishes nothing and leaves no recovery; late callbacks stay silent", async () => {
    let options: NewRecordingOptions | undefined
    const { service, events, outbox, db } = outboxHarness({
      record: async (input) => {
        options = input
        input.listener.step(stepAt(1))
        input.listener.warning("popup")
        input.listener.ended()
        throw new Error("Browser step: the start page could not be opened: net::ERR_CONNECTION_REFUSED")
      },
    })
    await expect(service.start(request)).rejects.toThrow(/could not start/)
    expect(events).toEqual([])
    expect(service.status()).toBeNull()
    expect(outbox.load()).toBeUndefined()
    expect(outboxRow(db)).toBeUndefined()
    options?.listener.step(stepAt(2))
    options?.listener.ended()
    expect(events).toEqual([])
    expect(service.status()).toBeNull()
  })

  it("S5 a failed attach closes the page and emits a single ended with no recovery or held output", async () => {
    let options: RecordingOptions | undefined
    const { service, events, closed, outbox, db } = outboxHarness({
      attach: async (_page, input) => {
        options = input
        input.listener.step(stepAt(1))
        input.listener.warning("popup")
        throw new Error("Browser step: the replayed page has no browser to record in")
      },
    })
    await expect(service.rerecord(rerecordRequest())).rejects.toThrow("The recording could not start: the replayed page has no browser to record in")
    expect(closed()).toBe(1)
    expect(events).toEqual([{ kind: "ended", recordingId: RECORDING_ID, workflowId: WORKFLOW, lastSeq: 0 }])
    expect(service.status()).toBeNull()
    expect(outbox.load()).toBeUndefined()
    expect(outboxRow(db)).toBeUndefined()
    options?.listener.step(stepAt(2))
    options?.listener.ended()
    expect(events).toHaveLength(1)
  })

  it("S6 requires anchorId and a matching nonempty re-record scope before reading workflows, and keeps nodeId for replay", async () => {
    const lookups = vi.fn()
    const secretsList = vi.fn(async () => [])
    const replay = vi.fn(async () => ({ kind: "page" as const, page: REPLAYED_PAGE, close: async () => undefined }))
    const { service, started, events } = harness({
      workflows: {
        getByIdInWorkspace: (workflowId, workspaceId) => {
          lookups(workflowId, workspaceId)
          if (workspaceId !== WORKSPACE) return undefined
          if (workflowId === WORKFLOW) return { nodes: WORKFLOW_NODES }
          if (workflowId === OTHER_WORKFLOW) return { nodes: [] }
          return undefined
        },
      },
      secrets: {
        list: secretsList,
        resolvePlaintext: async () => ({ plaintext: null }),
      },
      replay,
    })
    await expect(service.start({ ...request, anchorId: "" })).rejects.toThrow(ValidationError)
    await expect(service.start({ workspaceId: WORKSPACE, workflowId: WORKFLOW, environmentId: ENVIRONMENT, startUrl: "https://x.test" })).rejects.toThrow(ValidationError)
    expect(lookups).not.toHaveBeenCalled()
    expect(secretsList).not.toHaveBeenCalled()

    // Missing, empty or non-matching scopes are rejected before any repository read.
    for (const input of [
      replayRequest,
      rerecordRequest("delete", scopeFor("delete", { replacedIds: ["other"] })),
    ]) {
      await expect(service.rerecord(input)).rejects.toThrow(ValidationError)
    }
    expect(lookups).not.toHaveBeenCalled()
    // A scope on another operation is unrelated and refused before reading the workflow.
    for (const input of [
      { ...replayRequest, rerecordScope: scopeFor("delete") },
    ]) {
      await expect(service.recordAfter(input)).rejects.toThrow(ValidationError)
      await expect(service.repick(input)).rejects.toThrow(ValidationError)
    }
    expect(lookups).not.toHaveBeenCalled()
    expect(replay).not.toHaveBeenCalled()
    expect(secretsList).not.toHaveBeenCalled()
    expect(events).toEqual([])
    expect(started).toEqual([])

    // A valid re-record copies its scope to status and replays to the request's nodeId.
    const status = await service.rerecord({ ...replayRequestBase, nodeId: "delete", rerecordScope: scopeFor("delete") })
    expect(status).toMatchObject({ operation: "rerecord", nodeId: "delete", rerecordScope: scopeFor("delete") })
    expect(replay).toHaveBeenCalledWith(
      { workspaceId: WORKSPACE, workflowId: WORKFLOW, environmentId: ENVIRONMENT, stop: { beforeNodeId: "delete" } },
      expect.any(AbortSignal),
    )
    await service.stop()
    expect(events[0]).toEqual({ kind: "started", recordingId: RECORDING_ID, workflowId: WORKFLOW, status })
  })
})

describe("BrowserRecordingService M2.4 shutdown lifecycle", () => {
  it("Q1 a held step during a deferred start survives shutdown and success within the budget without a gap", async () => {
    vi.useFakeTimers()
    const gate = deferred<{ stop: () => Promise<void> }>()
    let stopCalls = 0
    let options: NewRecordingOptions | undefined
    const { service, events, outbox, db } = outboxHarness({
      record: (input) => {
        options = input
        input.listener.step(stepAt(1))
        return gate.promise
      },
    })
    const starting = service.start(request)
    await waitFor(() => options !== undefined)
    expect(service.status()).toBeNull()
    const shutdown = service.shutdown()
    let settled = false
    void shutdown.then(() => {
      settled = true
    })
    await vi.advanceTimersByTimeAsync(500)
    expect(settled).toBe(false)
    expect(service.status()).toBeNull()
    gate.resolve({
      stop: async () => {
        stopCalls++
        options?.listener.ended()
      },
    })
    await expect(starting).resolves.toMatchObject({ anchorId: "start" })
    await flush()
    expect(stopCalls).toBe(1)
    expect(events.map((event) => event.kind)).toEqual(["started", "step", "ended"])
    expect(service.status()).toEqual({
      status: { recordingId: RECORDING_ID, workspaceId: WORKSPACE, workflowId: WORKFLOW, operation: "record", anchorId: "start" },
      active: false,
      steps: [{ seq: 1, step: stepAt(1) }],
      lastSeq: 1,
      acknowledgedStepIds: [],
    })
    await vi.advanceTimersByTimeAsync(QUIT_ACK_BUDGET_MS - 500)
    expect(settled).toBe(true)
    await shutdown
    expect(outbox.load()).toEqual({
      status: { recordingId: RECORDING_ID, workspaceId: WORKSPACE, workflowId: WORKFLOW, operation: "record", anchorId: "start" },
      steps: [{ seq: 1, step: stepAt(1) }],
      lastSeq: 1,
      acknowledgedStepIds: [],
    })
    const raw = outboxRow(db) ?? ""
    expect(raw).not.toContain("delivery-unproven")
    expect(stopCalls).toBe(1)
  })

  it.each([
    ["with a held step", true],
    ["without any steps", false],
  ])("Q2 unresolved start %s seals at the 3000 ms deadline, salvages, and ignores late success after the DB closes", async (_what, withStep) => {
    vi.useFakeTimers()
    const gate = deferred<{ stop: () => Promise<void> }>()
    let stopCalls = 0
    let options: NewRecordingOptions | undefined
    const { service, events, outbox, db } = outboxHarness({
      record: (input) => {
        options = input
        if (withStep) input.listener.step(stepAt(1))
        return gate.promise
      },
    })
    const starting = service.start(request)
    await waitFor(() => options !== undefined)
    const shutdown = service.shutdown()
    let settled = false
    void shutdown.then(() => {
      settled = true
    })
    await vi.advanceTimersByTimeAsync(2_999)
    expect(settled).toBe(false)
    expect(outboxRow(db)).toBeUndefined()
    expect(events).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    await shutdown
    expect(settled).toBe(true)
    const gap = deliveryUnprovenGap("browser-1700000000000-2")
    const savedSteps = withStep
      ? [{ seq: 1, step: stepAt(1) }, { seq: 2, step: gap }]
      : [{ seq: 1, step: deliveryUnprovenGap("browser-1700000000000-1") }]
    const expected = {
      status: { recordingId: RECORDING_ID, workspaceId: WORKSPACE, workflowId: WORKFLOW, operation: "record", anchorId: "start" },
      steps: savedSteps,
      lastSeq: savedSteps.length,
      acknowledgedStepIds: [],
    }
    expect(outbox.load()).toEqual(expected)
    expect(events).toEqual([])
    expect(options?.signal?.aborted).toBe(true)
    expect(service.status()).toEqual({ ...expected, active: false })

    db.close()
    databases.splice(databases.indexOf(db), 1)
    const recording = {
      stopCount: 0,
      async stop() {
        this.stopCount++
      },
    }
    gate.resolve(recording)
    await expect(starting).resolves.toMatchObject({ anchorId: "start" })
    await flush()
    expect(recording.stopCount).toBe(1)
    expect(stopCalls).toBe(0)
    expect(events).toEqual([])
    expect(service.status()).toEqual({ ...expected, active: false })
    expect(() => service.status()).not.toThrow()
    expect(() => service.ack({ recordingId: RECORDING_ID, seq: 1 })).not.toThrow()
    expect(service.status()).toEqual({ ...expected, active: false })
  })

  it("Q2 late rejection after the DB closes cannot alter the sealed recovery", async () => {
    vi.useFakeTimers()
    const gate = deferred<{ stop: () => Promise<void> }>()
    let entered = false
    const { service, events, outbox, db } = outboxHarness({
      record: () => {
        entered = true
        return gate.promise
      },
    })
    const starting = service.start(request)
    await waitFor(() => entered)
    const shutdown = service.shutdown()
    await vi.advanceTimersByTimeAsync(QUIT_ACK_BUDGET_MS)
    await shutdown
    const expected = {
      status: { recordingId: RECORDING_ID, workspaceId: WORKSPACE, workflowId: WORKFLOW, operation: "record", anchorId: "start" },
      steps: [{ seq: 1, step: deliveryUnprovenGap("browser-1700000000000-1") }],
      lastSeq: 1,
      acknowledgedStepIds: [],
    }
    expect(outbox.load()).toEqual(expected)
    db.close()
    databases.splice(databases.indexOf(db), 1)
    const rejected = expect(starting).rejects.toThrow("The recording could not start: cancelled late")
    gate.reject(new Error("Browser step: cancelled late"))
    await rejected
    expect(events).toEqual([])
    expect(service.status()).toEqual({ ...expected, active: false })
  })

  it("Q3 known failures before the cutoff persist nothing; a failed attach closes and emits one ended only", async () => {
    vi.useFakeTimers()
    const startGate = deferred<{ stop: () => Promise<void> }>()
    let startOptions: NewRecordingOptions | undefined
    const failedStart = outboxHarness({
      record: (input) => {
        startOptions = input
        input.listener.step(stepAt(1))
        return startGate.promise
      },
    })
    const starting = failedStart.service.start(request)
    await waitFor(() => startOptions !== undefined)
    let startSettled = false
    const startShutdown = failedStart.service.shutdown()
    void startShutdown.then(() => {
      startSettled = true
    })
    await vi.advanceTimersByTimeAsync(10)
    const startRejected = expect(starting).rejects.toThrow("The recording could not start: launch failed")
    startGate.reject(new Error("launch failed"))
    await startRejected
    await flush()
    expect(startSettled).toBe(true)
    expect(failedStart.events).toEqual([])
    expect(failedStart.outbox.load()).toBeUndefined()
    expect(failedStart.service.status()).toBeNull()
    startOptions?.listener.step(stepAt(2))
    expect(failedStart.events).toEqual([])

    const attachGate = deferred<{ stop: () => Promise<void> }>()
    let attachOptions: RecordingOptions | undefined
    const failedAttach = outboxHarness({
      attach: (_page, input) => {
        attachOptions = input
        input.listener.step(stepAt(1))
        input.listener.warning("popup")
        return attachGate.promise
      },
    })
    const rerecording = failedAttach.service.rerecord(rerecordRequest())
    await waitFor(() => attachOptions !== undefined)
    let attachSettled = false
    const attachShutdown = failedAttach.service.shutdown()
    void attachShutdown.then(() => {
      attachSettled = true
    })
    await vi.advanceTimersByTimeAsync(10)
    const attachRejected = expect(rerecording).rejects.toThrow("The recording could not start: attach failed")
    attachGate.reject(new Error("attach failed"))
    await attachRejected
    await flush()
    expect(attachSettled).toBe(true)
    expect(failedAttach.closed()).toBe(1)
    expect(failedAttach.events).toEqual([{ kind: "ended", recordingId: RECORDING_ID, workflowId: WORKFLOW, lastSeq: 0 }])
    expect(failedAttach.outbox.load()).toBeUndefined()
    expect(failedAttach.service.status()).toBeNull()
    attachOptions?.listener.step(stepAt(2))
    expect(failedAttach.events).toHaveLength(1)
  })

  it("Q3 does not duplicate a terminal gap when the salvaged output already ends with delivery-unproven", async () => {
    vi.useFakeTimers()
    const gate = deferred<{ stop: () => Promise<void> }>()
    const heldGap = deliveryUnprovenGap("browser-1700000000000-1")
    let entered = false
    const { service, outbox } = outboxHarness({
      record: (input) => {
        entered = true
        input.listener.step(heldGap)
        return gate.promise
      },
    })
    const starting = service.start(request)
    await waitFor(() => entered)
    const shutdown = service.shutdown()
    await vi.advanceTimersByTimeAsync(QUIT_ACK_BUDGET_MS)
    await shutdown
    const expected = {
      status: { recordingId: RECORDING_ID, workspaceId: WORKSPACE, workflowId: WORKFLOW, operation: "record", anchorId: "start" },
      steps: [{ seq: 1, step: heldGap }],
      lastSeq: 1,
      acknowledgedStepIds: [],
    }
    expect(outbox.load()).toEqual(expected)
    gate.resolve({ stop: async () => undefined })
    await expect(starting).resolves.toMatchObject({ anchorId: "start" })
    expect(outbox.load()).toEqual(expected)
  })

  it.each([
    ["resolves", () => Promise.resolve(undefined)],
    ["hangs", () => new Promise<void>(() => undefined)],
    ["rejects", () => Promise.reject(new Error("stop failed"))],
  ] as const)("Q4 a stop that %s is not evidence: deadline seals, salvages and adds one gap even with zero steps", async (_what, stop) => {
    vi.useFakeTimers()
    const gate = deferred<{ stop: () => Promise<void> }>()
    let stopCalls = 0
    let entered = false
    const { service, events, outbox, db } = outboxHarness({
      record: () => {
        entered = true
        return gate.promise
      },
    })
    const starting = service.start(request)
    await waitFor(() => entered)
    const first = service.shutdown()
    const second = service.shutdown()
    expect(second).toBe(first)
    await expect(service.start(request)).rejects.toBeInstanceOf(ConflictError)
    await vi.advanceTimersByTimeAsync(2_999)
    gate.resolve({
      stop: () => {
        stopCalls++
        return stop()
      },
    })
    await expect(starting).resolves.toMatchObject({ anchorId: "start" })
    await flush()
    expect(stopCalls).toBe(1)
    expect(events.map((event) => event.kind)).toEqual(["started"])
    expect(service.status()?.active).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    await first
    const expected = {
      status: { recordingId: RECORDING_ID, workspaceId: WORKSPACE, workflowId: WORKFLOW, operation: "record", anchorId: "start" },
      steps: [{ seq: 1, step: deliveryUnprovenGap("browser-1700000000000-1") }],
      lastSeq: 1,
      acknowledgedStepIds: [],
    }
    expect(outbox.load()).toEqual(expected)
    expect(service.status()).toEqual({ ...expected, active: false })
    expect(stopCalls).toBe(1)
    expect(() => service.ack({ recordingId: RECORDING_ID, seq: 1 })).not.toThrow()
    expect(service.status()).toEqual({ ...expected, active: false })
    db.close()
    databases.splice(databases.indexOf(db), 1)
  })

  it("Q4 concurrent shutdown shares one promise, stops once, and seals once", async () => {
    vi.useFakeTimers()
    const gate = deferred<{ stop: () => Promise<void> }>()
    let stopCalls = 0
    let entered = false
    const { service, outbox } = outboxHarness({
      record: () => {
        entered = true
        return gate.promise
      },
    })
    const starting = service.start(request)
    await waitFor(() => entered)
    const first = service.shutdown()
    const second = service.shutdown()
    expect(first).toBe(second)
    await expect(service.start(request)).rejects.toBeInstanceOf(ConflictError)
    await vi.advanceTimersByTimeAsync(QUIT_ACK_BUDGET_MS)
    await first
    gate.resolve({
      stop: async () => {
        stopCalls++
      },
    })
    await expect(starting).resolves.toMatchObject({ anchorId: "start" })
    expect(stopCalls).toBe(1)
    const saved = outbox.load()
    expect(saved?.steps).toHaveLength(1)
    expect(saved?.steps[0]?.step.config).toEqual({ action: "needs-review", reason: "delivery-unproven" })
  })

  it("Q5 matching discard aborts acquisition immediately, suppresses late output and stops a late success once; wrong scope is a no-op", async () => {
    const gate = deferred<{ stop: () => Promise<void> }>()
    let stopCalls = 0
    let options: NewRecordingOptions | undefined
    const { service, events, outbox, db } = outboxHarness({
      record: (input) => {
        options = input
        input.listener.step(stepAt(1))
        return gate.promise
      },
    })
    const starting = service.start(request)
    await waitFor(() => options !== undefined)
    service.discard({ workspaceId: "ws-other", workflowId: WORKFLOW })
    service.discard({ workspaceId: WORKSPACE, workflowId: OTHER_WORKFLOW })
    expect(options?.signal?.aborted).toBe(false)
    service.discard({ workspaceId: WORKSPACE, workflowId: WORKFLOW })
    expect(options?.signal?.aborted).toBe(true)
    expect(events).toEqual([{ kind: "ended", recordingId: RECORDING_ID, workflowId: WORKFLOW, lastSeq: 0 }])
    expect(service.status()).toBeNull()
    expect(outbox.load()).toBeUndefined()
    expect(outboxRow(db)).toBeUndefined()
    const recording = {
      stopCount: 0,
      async stop() {
        this.stopCount++
      },
    }
    gate.resolve(recording)
    await expect(starting).resolves.toMatchObject({ anchorId: "start" })
    expect(recording.stopCount).toBe(1)
    expect(stopCalls).toBe(0)
    options?.listener.step(stepAt(2))
    options?.listener.warning("late")
    options?.listener.ended()
    expect(events).toEqual([{ kind: "ended", recordingId: RECORDING_ID, workflowId: WORKFLOW, lastSeq: 0 }])
    expect(service.status()).toBeNull()
    expect(recording.stopCount).toBe(1)
    service.discard({ workspaceId: WORKSPACE, workflowId: WORKFLOW })
    expect(recording.stopCount).toBe(1)

    // A replacement recording is unaffected by the discarded recorder.
    const replacement = outboxHarness()
    await replacement.service.start(request)
    replacement.service.discard({ workspaceId: WORKSPACE, workflowId: WORKFLOW })
    const next = await replacement.service.start({ ...request, workflowId: OTHER_WORKFLOW })
    options?.listener.ended()
    expect(replacement.service.status()).toMatchObject({ status: next, active: true })
    await replacement.service.stop()
  })

  it("Q5 ack before the cutoff settles an ended recording, drops its outbox and seals without persistence", async () => {
    vi.useFakeTimers()
    const { service, started, outbox, events } = outboxHarness()
    const status = await service.start(request)
    started[0]?.listener.step(stepAt(1))
    await service.stop()
    const shutdown = service.shutdown()
    await vi.advanceTimersByTimeAsync(100)
    service.ack({ recordingId: status.recordingId, seq: 1 })
    await shutdown
    expect(outbox.load()).toBeUndefined()
    expect(service.status()).toBeNull()
    expect(events.at(-1)).toEqual({ kind: "ended", recordingId: RECORDING_ID, workflowId: WORKFLOW, lastSeq: 1 })
  })

  it("Q6 shutdown cancels a held secret lookup without launching a recorder or touching the DB after seal", async () => {
    const secretsGate = deferred<readonly { readonly name: string }[]>()
    const resolvePlaintext = vi.fn(async () => ({ plaintext: "secret" }))
    let recordCalls = 0
    let listed = false
    const { service, events, outbox, db } = outboxHarness({
      secrets: {
        list: () => {
          listed = true
          return secretsGate.promise
        },
        resolvePlaintext,
      },
      record: async () => {
        recordCalls++
        return { stop: async () => undefined }
      },
    })
    const starting = service.start(request)
    await waitFor(() => listed)
    const shutdown = service.shutdown()
    await shutdown
    expect(outboxRow(db)).toBeUndefined()
    expect(outbox.load()).toBeUndefined()
    db.close()
    databases.splice(databases.indexOf(db), 1)
    secretsGate.resolve([{ name: "TEST_PASSWORD" }])
    await expect(starting).resolves.toMatchObject({ anchorId: "start" })
    expect(recordCalls).toBe(0)
    expect(resolvePlaintext).not.toHaveBeenCalled()
    expect(events).toEqual([])
    expect(service.status()).toBeNull()
  })

  it("Q6 shutdown cancels a held replay and closes the late page without attaching or touching the DB", async () => {
    const replayGate = deferred<ReplayOutcome>()
    let pageClosed = 0
    let attachCalls = 0
    let replayed = false
    const { service, events, outbox, db } = outboxHarness({
      replay: () => {
        replayed = true
        return replayGate.promise
      },
      attach: async () => {
        attachCalls++
        return { stop: async () => undefined }
      },
    })
    const rerecording = service.rerecord(rerecordRequest())
    await waitFor(() => replayed)
    const shutdown = service.shutdown()
    await shutdown
    expect(outboxRow(db)).toBeUndefined()
    expect(outbox.load()).toBeUndefined()
    db.close()
    databases.splice(databases.indexOf(db), 1)
    replayGate.resolve({
      kind: "page",
      page: REPLAYED_PAGE,
      close: async () => {
        pageClosed++
      },
    })
    await expect(rerecording).resolves.toBeNull()
    expect(pageClosed).toBe(1)
    expect(attachCalls).toBe(0)
    expect(events).toEqual([])
    expect(service.status()).toBeNull()
  })

  it("Q6 shutdown cancels a held picker without publishing a late pick and closes the page once", async () => {
    const pickGate = deferred<PickOutcome>()
    let pageClosed = 0
    let picking = false
    const { service, events, outbox } = outboxHarness({
      replay: async () => ({
        kind: "page",
        page: REPLAYED_PAGE,
        close: async () => {
          pageClosed++
        },
      }),
      pick: () => {
        picking = true
        return pickGate.promise
      },
    })
    const repicking = service.repick(replayRequest)
    await waitFor(() => picking)
    expect(events.map((event) => event.kind)).toEqual(["replayed"])
    const shutdown = service.shutdown()
    await shutdown
    expect(pageClosed).toBe(1)
    await flush()
    pickGate.resolve({ kind: "locator", locator: { kind: "role", role: "button", name: "Remove" } })
    await expect(repicking).resolves.toBeUndefined()
    expect(pageClosed).toBe(1)
    expect(events.map((event) => event.kind)).toEqual(["replayed"])
    expect(outbox.load()).toBeUndefined()
    expect(service.status()).toBeNull()
  })

  it("Q6 shutdown salvages held attach output at the deadline, aborts its signal, stops a late success once, and closes a late rejection", async () => {
    vi.useFakeTimers()
    const attachGate = deferred<{ stop: () => Promise<void> }>()
    let attachOptions: RecordingOptions | undefined
    let stopCalls = 0
    let pageClosed = 0
    const { service, events, outbox, db } = outboxHarness({
      replay: async () => ({
        kind: "page",
        page: REPLAYED_PAGE,
        close: async () => {
          pageClosed++
        },
      }),
      attach: (_page, options) => {
        attachOptions = options
        options.listener.step(stepAt(1))
        return attachGate.promise
      },
    })
    const rerecording = service.rerecord(rerecordRequest())
    await waitFor(() => attachOptions !== undefined)
    const shutdown = service.shutdown()
    await vi.advanceTimersByTimeAsync(QUIT_ACK_BUDGET_MS)
    await shutdown
    const expected = {
      status: {
        recordingId: RECORDING_ID,
        workspaceId: WORKSPACE,
        workflowId: WORKFLOW,
        operation: "rerecord",
        nodeId: "delete",
        rerecordScope: scopeFor("delete"),
      },
      steps: [
        { seq: 1, step: stepAt(1) },
        { seq: 2, step: deliveryUnprovenGap("browser-1700000000000-2") },
      ],
      lastSeq: 2,
      acknowledgedStepIds: [],
    }
    expect(outbox.load()).toEqual(expected)
    expect(attachOptions?.signal?.aborted).toBe(true)
    expect(events).toEqual([])
    db.close()
    databases.splice(databases.indexOf(db), 1)
    const recording = {
      stopCount: 0,
      async stop() {
        this.stopCount++
      },
    }
    attachGate.resolve(recording)
    await expect(rerecording).resolves.toBeNull()
    expect(recording.stopCount).toBe(1)
    expect(stopCalls).toBe(0)
    expect(pageClosed).toBe(0)
    expect(events).toEqual([])
    expect(service.status()).toEqual({ ...expected, active: false })

    const rejectGate = deferred<{ stop: () => Promise<void> }>()
    let rejectPageClosed = 0
    let rejectAttachCalled = false
    const failed = outboxHarness({
      replay: async () => ({
        kind: "page",
        page: REPLAYED_PAGE,
        close: async () => {
          rejectPageClosed++
        },
      }),
      attach: () => {
        rejectAttachCalled = true
        return rejectGate.promise
      },
    })
    const rejectedRerecord = failed.service.rerecord(rerecordRequest())
    await waitFor(() => rejectAttachCalled)
    const failedShutdown = failed.service.shutdown()
    await vi.advanceTimersByTimeAsync(QUIT_ACK_BUDGET_MS)
    await failedShutdown
    failed.db.close()
    databases.splice(databases.indexOf(failed.db), 1)
    rejectGate.reject(new Error("late attach failure"))
    await expect(rejectedRerecord).resolves.toBeNull()
    expect(rejectPageClosed).toBe(1)
    expect(failed.events).toEqual([])
    expect(failed.service.status()).toMatchObject({ active: false, status: { operation: "rerecord" } })
  })
})

describe("BrowserRecordingService real start failure", () => {
  let channel: BrowserChannel | undefined
  beforeAll(async () => {
    channel = await findTestBrowser()
  }, BROWSER_SEARCH_TIMEOUT_MS)

  it(
    "a start page that cannot open never shows an environment value",
    async ({ skip }) => {
      if (channel === undefined) {
        skip()
        return
      }
      const realChannel = channel
      const marker = "M0PWSERVICESTART73xzq"
      const probe = createServer()
      await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve))
      const port = (probe.address() as AddressInfo).port
      await new Promise<void>((resolve) => probe.close(() => resolve()))
      const refused = `http://user:${marker}@127.0.0.1:${port}/?token=${marker}`
      const { service, events } = harness({
        environments: {
          getById: (environmentId) => (environmentId === ENVIRONMENT ? { workspaceId: WORKSPACE } : undefined),
          resolveEffectiveVariables: () => ({ BASE_URL: refused }),
        },
        launch: () => ({ channel: realChannel }),
        record: (options) => BrowserRecording.start({ ...options, launch: { ...options.launch, headless: true } }),
      })
      let error: unknown
      try {
        await service.start({ ...request, startUrl: "{{env.BASE_URL}}" })
      } catch (caught) {
        error = caught
      }
      expect(error).toBeInstanceOf(ValidationError)
      const message = error instanceof Error ? error.message : ""
      expect(message).toMatch(/^The recording could not start: the start page could not be opened: /)
      expect(message).not.toContain(marker)
      expect(message).not.toContain("127.0.0.1")
      expect(events).toEqual([])
      expect(service.status()).toBeNull()
    },
    BROWSER_TEST_TIMEOUT_MS,
  )
})


describe("BrowserRecordingService start stop cancellation and seal diagnostics", () => {
  it("rejects a start stopped during environment lookup, publishes nothing, frees the slot and never launches", async () => {
    let serviceRef: BrowserRecordingService | undefined
    let stoppedDuringLookup = false
    let recordCalls = 0
    const { service, events, started, outbox, db } = outboxHarness({
      environments: {
        getById: (environmentId) => (environmentId === ENVIRONMENT ? { workspaceId: WORKSPACE } : undefined),
        resolveEffectiveVariables: () => {
          if (!stoppedDuringLookup) {
            stoppedDuringLookup = true
            void serviceRef?.stop()
          }
          return { BASE_URL: "http://127.0.0.1:4777" }
        },
      },
      record: async (options) => {
        recordCalls++
        return { stop: async () => options.listener.ended() }
      },
    })
    serviceRef = service
    const starting = service.start(request)
    const failure = await starting.catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(ValidationError)
    expect(failure instanceof Error ? failure.message : "").toBe("The recording could not start: the recording was cancelled")
    expect(events).toEqual([])
    expect(started).toEqual([])
    expect(recordCalls).toBe(0)
    expect(service.status()).toBeNull()
    expect(outbox.load()).toBeUndefined()
    expect(outboxRow(db)).toBeUndefined()
    // The next start can claim the slot immediately and launches normally.
    const next = service.start(request)
    await expect(next).resolves.toMatchObject({ operation: "record", anchorId: "start" })
    expect(recordCalls).toBe(1)
    expect(events.map((event) => event.kind)).toEqual(["started"])
    await service.stop()
  })

  it("rejects a start stopped while secrets are being listed, suppresses output and allows an immediate retry", async () => {
    const gate = deferred<readonly { readonly name: string }[]>()
    let gated = true
    let listed = false
    let recordCalls = 0
    const { service, events, started, outbox, db } = outboxHarness({
      secrets: {
        list: () => {
          listed = true
          return gated ? gate.promise : Promise.resolve([{ name: "TEST_PASSWORD" }])
        },
        resolvePlaintext: async () => ({ plaintext: "fixture-pass-2468" }),
      },
      record: async (options) => {
        recordCalls++
        return { stop: async () => options.listener.ended() }
      },
    })
    const starting = service.start(request)
    await waitFor(() => listed)
    await expect(service.stop()).resolves.toBeUndefined()
    gate.resolve([{ name: "TEST_PASSWORD" }])
    const failure = await starting.catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(ValidationError)
    expect(failure instanceof Error ? failure.message : "").toBe("The recording could not start: the recording was cancelled")
    expect(events).toEqual([])
    expect(started).toEqual([])
    expect(recordCalls).toBe(0)
    expect(service.status()).toBeNull()
    expect(outbox.load()).toBeUndefined()
    expect(outboxRow(db)).toBeUndefined()
    gated = false
    await expect(service.start(request)).resolves.toMatchObject({ operation: "record", anchorId: "start" })
    expect(recordCalls).toBe(1)
    expect(events.map((event) => event.kind)).toEqual(["started"])
    await service.stop()
  })

  it("logs one fixed message and still seals when saving the outbox throws", async () => {
    vi.useFakeTimers()
    const gate = deferred<{ stopCount: number; stop(): Promise<void> }>()
    let options: NewRecordingOptions | undefined
    const { service, events, outbox, db } = outboxHarness({
      record: (input) => {
        options = input
        input.listener.step(stepAt(1))
        return gate.promise
      },
    })
    const marker = "M24SAVELEAKMARKER"
    const saveSpy = vi.spyOn(outbox, "save").mockImplementation(() => {
      throw new Error(`could not save ${marker}`)
    })
    const log = getLogger("browser-recording")
    const logSpies = [
      vi.spyOn(log, "debug").mockImplementation(() => undefined),
      vi.spyOn(log, "info").mockImplementation(() => undefined),
      vi.spyOn(log, "warn").mockImplementation(() => undefined),
      vi.spyOn(log, "error").mockImplementation(() => undefined),
    ]
    try {
      const starting = service.start(request)
      await waitFor(() => options !== undefined)
      const shutdown = service.shutdown()
      await vi.advanceTimersByTimeAsync(QUIT_ACK_BUDGET_MS)
      await expect(shutdown).resolves.toBeUndefined()
      expect(saveSpy).toHaveBeenCalledOnce()
      const records = logSpies.flatMap((spy) => spy.mock.calls.map((args) => args as readonly unknown[]))
      expect(records).toEqual([["could not persist the recording outbox during shutdown"]])
      expect(JSON.stringify(records)).not.toContain(marker)
      expect(JSON.stringify(records)).not.toContain("browser-")
      expect(JSON.stringify(records)).not.toContain("recording-")
      expect(JSON.stringify(records)).not.toContain(WORKSPACE)
      expect(outboxRow(db)).toBeUndefined()
      expect(options?.signal?.aborted).toBe(true)
      const expected = {
        status: { recordingId: RECORDING_ID, workspaceId: WORKSPACE, workflowId: WORKFLOW, operation: "record", anchorId: "start" },
        steps: [
          { seq: 1, step: stepAt(1) },
          { seq: 2, step: deliveryUnprovenGap("browser-1700000000000-2") },
        ],
        lastSeq: 2,
        acknowledgedStepIds: [],
      }
      expect(service.status()).toEqual({ ...expected, active: false })
      const recording = {
        stopCount: 0,
        async stop() {
          this.stopCount++
        },
      }
      gate.resolve(recording)
      await expect(starting).resolves.toMatchObject({ anchorId: "start" })
      expect(recording.stopCount).toBe(1)
      expect(events).toEqual([])
      expect(service.status()).toEqual({ ...expected, active: false })
    } finally {
      for (const spy of logSpies) spy.mockRestore()
      saveSpy.mockRestore()
    }
  })
})

describe("BrowserRecordingService browser settings", () => {
  const machine = { locale: "fr-FR", timezoneId: "Europe/Paris" }
  const workflowWith = (browser?: { locale?: string; timezoneId?: string }) => ({
    name: "Checkout",
    nodes: WORKFLOW_NODES,
    edges: [],
    variables: {},
    rev: 1,
    ...(browser !== undefined ? { browser } : {}),
  })

  it("records with the machine's values and reports them, while stored values win", async () => {
    const { service, started } = harness({
      machine: () => machine,
      workflows: {
        getByIdInWorkspace: (workflowId, workspaceId) =>
          workspaceId === WORKSPACE && workflowId === WORKFLOW ? workflowWith({ locale: "de-DE" }) : undefined,
      },
    })

    const status = await service.start(request)

    expect(status.browser).toEqual({ locale: "de-DE", timezoneId: "Europe/Paris" })
    expect(started[0]?.launch.page).toEqual({ locale: "de-DE", timezoneId: "Europe/Paris" })
    expect(service.status()?.status.browser).toEqual({ locale: "de-DE", timezoneId: "Europe/Paris" })
  })

  it("passes the machine's values to a re-record's replay and none to a re-pick", async () => {
    const english = { locale: "en-US", timezoneId: "UTC" }
    const picked = harness({
      machine: () => english,
      workflows: { getByIdInWorkspace: (id, ws) => ws === WORKSPACE && id === WORKFLOW ? workflowWith() : undefined },
    })
    await picked.service.repick(replayRequestBase)
    expect(picked.replays[0]).not.toHaveProperty("page")

    const rerecorded = harness({
      machine: () => english,
      workflows: { getByIdInWorkspace: (id, ws) => ws === WORKSPACE && id === WORKFLOW ? workflowWith() : undefined },
      replay: async (replayRequest) => {
        rerecorded.replays.push(replayRequest)
        return { kind: "page", page: REPLAYED_PAGE, browser: english, close: async () => undefined }
      },
    })
    const status = await rerecorded.service.rerecord(rerecordRequest())
    expect(rerecorded.replays[0]?.page).toEqual(english)
    expect(status?.browser).toEqual(english)
  })

  it("refuses a stored setting this machine does not support", async () => {
    const { service } = harness({
      machine: () => machine,
      workflows: {
        getByIdInWorkspace: (id, ws) =>
          ws === WORKSPACE && id === WORKFLOW ? workflowWith({ locale: "xx-YY" }) : undefined,
      },
    })
    await expect(service.start(request)).rejects.toThrow(
      'the workflow "Checkout" sets the language "xx-YY", which is not supported on this machine. Change it in Browser for this workflow.',
    )
  })

  it("takes this machine's values on a workflow that already has browser steps and no stored settings", async () => {
    const { service, started } = harness({
      machine: () => machine,
      workflows: { getByIdInWorkspace: (id, ws) => ws === WORKSPACE && id === WORKFLOW ? workflowWith() : undefined },
    })
    const status = await service.start(request)
    expect(status.browser).toEqual(machine)
    expect(started[0]?.launch.page).toEqual(machine)
  })

  it("keeps the browser settings a recording ran with across quit and resume", async () => {
    const previous = outboxHarness({
      machine: () => machine,
      workflows: {
        getByIdInWorkspace: (workflowId, workspaceId) =>
          workspaceId === WORKSPACE && workflowId === WORKFLOW ? workflowWith() : undefined,
      },
    })
    const status = await previous.service.start(request)
    expect(status.browser).toEqual(machine)
    previous.started[0]?.listener.step(stepAt(1))
    await shutdownAfterBudget(previous.service)

    expect(previous.outbox.load()?.status.browser).toEqual(machine)

    const restored = harness({ outbox: previous.outbox, machine: () => ({ locale: "en-US", timezoneId: "UTC" }) })
    expect(restored.service.status()?.status.browser).toEqual(machine)
  })
})

describe("BrowserRecordingService desktop language fallback", () => {
  let channel: BrowserChannel | undefined
  beforeAll(async () => {
    channel = await findTestBrowser()
  }, BROWSER_SEARCH_TIMEOUT_MS)

  const workflowWith = (browser?: { locale?: string; timezoneId?: string }) => ({
    name: "Checkout",
    nodes: WORKFLOW_NODES,
    edges: [],
    variables: {},
    rev: 1,
    ...(browser !== undefined ? { browser } : {}),
  })

  it(
    "falls back to en-US for a desktop language the browser refuses, keeping the time zone",
    async ({ skip }) => {
      if (channel === undefined) {
        skip()
        return
      }
      const realChannel = channel
      const probe = createServer((_request, response) => {
        response.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>Probe</title><p>ok</p>")
      })
      await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve))
      const base = `http://127.0.0.1:${(probe.address() as AddressInfo).port}`
      const started: BrowserRecording[] = []
      const { service, events } = harness({
        machine: () => ({ locale: "eu", timezoneId: "Europe/Paris" }),
        workflows: { getByIdInWorkspace: (id, ws) => ws === WORKSPACE && id === WORKFLOW ? workflowWith() : undefined },
        launch: () => ({ channel: realChannel }),
        record: async (options) => {
          const recording = await BrowserRecording.start({ ...options, launch: { ...options.launch, headless: true } })
          started.push(recording)
          return recording
        },
      })
      try {
        const status = await service.start({ ...request, startUrl: `${base}/` })
        expect(status.browser).toEqual({ locale: "en-US", timezoneId: "Europe/Paris" })
        expect(await started[0]?.page?.evaluate(() => Intl.DateTimeFormat().resolvedOptions().locale)).toBe("en-US")
        expect(events[0]?.kind).toBe("started")
        const warning = events.find((event) => event.kind === "warning")
        const message = warning !== undefined && warning.kind === "warning" ? warning.message : ""
        expect(message).toContain("eu")
        expect(message).toContain("en-US")
        expect(message).toContain("Browser for this workflow")
        expect(events.find((event) => event.kind === "started")).toMatchObject({
          status: { browser: { locale: "en-US", timezoneId: "Europe/Paris" } },
        })
        await service.stop()
      } finally {
        await service.stop().catch(() => undefined)
        for (const recording of started) await recording.page?.context().browser()?.close().catch(() => undefined)
        probe.closeAllConnections()
        await new Promise<void>((resolve) => probe.close(() => resolve()))
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "still refuses a language stored on the workflow",
    async ({ skip }) => {
      if (channel === undefined) {
        skip()
        return
      }
      const realChannel = channel
      const started: BrowserRecording[] = []
      const { service, events } = harness({
        machine: () => ({ locale: "fr-FR", timezoneId: "Europe/Paris" }),
        workflows: { getByIdInWorkspace: (id, ws) => ws === WORKSPACE && id === WORKFLOW ? workflowWith({ locale: "eu" }) : undefined },
        launch: () => ({ channel: realChannel }),
        record: async (options) => {
          const recording = await BrowserRecording.start({ ...options, launch: { ...options.launch, headless: true } })
          started.push(recording)
          return recording
        },
      })
      try {
        await expect(service.start({ ...request, startUrl: "http://127.0.0.1:1/" })).rejects.toThrow(
          /the language "eu" is not supported by this browser\. Choose another under "Browser for this workflow", or use another browser\./,
        )
        expect(events).toEqual([])
        expect(service.status()).toBeNull()
      } finally {
        await service.stop().catch(() => undefined)
        for (const recording of started) await recording.page?.context().browser()?.close().catch(() => undefined)
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "checks the desktop language before a re-record replay, so an earlier HTTP step runs once",
    async ({ skip }) => {
      if (channel === undefined) {
        skip()
        return
      }
      const realChannel = channel
      const hits: string[] = []
      const web = createServer((request, response) => {
        hits.push(`${request.method} ${request.url}`)
        response.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>Probe</title><button>Delete</button>")
      })
      await new Promise<void>((resolve) => web.listen(0, "127.0.0.1", resolve))
      const base = `http://127.0.0.1:${(web.address() as AddressInfo).port}`
      const db = initDatabase({ databasePath: ":memory:" })
      const attached: Page[] = []
      try {
        const workflows = new WorkflowRepository(db.kvStore)
        const runs = new RunRepository(db.kvStore)
        const workspaceId = new WorkspaceRepository(db.kvStore).create({ name: "Local", slug: "local" }).workspaceId
        const clock = new FixedClockProvider("2026-01-02T03:04:05.000Z")
        const rng = new SeededRandomProvider("0xDEADBEEF")
        const scheduler = new RunScheduler({
          runs,
          workflows,
          http: new SafeHttp(),
          functions: new DynamicFunctions(clock, rng),
          clock,
          rng,
        })
        const node = (nodeId: string, type: string, config?: Record<string, unknown>): WorkflowNode =>
          ({ nodeId, type, position: { x: 0, y: 0 }, ...(config ? { config } : {}) }) as WorkflowNode
        const nodes = [
          node("start", "start"),
          node("order", "http-request", { method: "POST", url: `${base}/create-order`, body: "{}" }),
          node("open", "browser", { action: "navigate", url: `${base}/` }),
          node("delete", "browser", { action: "click", locator: DELETE_BUTTON }),
          node("end", "end"),
        ]
        const edges = nodes.slice(1).map((next, index) => ({ edgeId: `e${index}`, source: nodes[index]!.nodeId, target: next.nodeId }))
        const workflow = workflows.create({ workspaceId, name: "Checkout", nodes, edges, variables: {} })
        const replayPages: Array<ReplayRequest["page"]> = []
        const { service, events } = harness({
          machine: () => ({ locale: "eu", timezoneId: "Europe/Paris" }),
          workflows: { getByIdInWorkspace: (id, ws) => ws === workspaceId && id === workflow.workflowId ? workflow : undefined },
          launch: () => ({ channel: realChannel }),
          replay: (replayRequest, signal) => {
            replayPages.push(replayRequest.page)
            return replayToNode(scheduler, { channel: realChannel, headless: true }, replayRequest, signal)
          },
          attach: async (page, options) => {
            attached.push(page)
            return {
              stop: async () => {
                await page.context().browser()?.close().catch(() => undefined)
                options.listener.ended()
              },
            }
          },
        })
        try {
          const status = await service.rerecord({
            workspaceId,
            workflowId: workflow.workflowId,
            environmentId: null,
            nodeId: "delete",
            rerecordScope: {
              predecessorId: "open",
              replacedIds: ["delete"],
              successorId: null,
              frameId: null,
              digest: "a".repeat(64),
            },
          })
          expect(status?.browser).toEqual({ locale: "en-US", timezoneId: "Europe/Paris" })
          expect(hits.filter((hit) => hit === "POST /create-order")).toHaveLength(1)
          expect(replayPages).toEqual([{ locale: "en-US", timezoneId: "Europe/Paris" }])
          expect(events.map((event) => event.kind)).toEqual(["started", "warning"])
          const warning = events.find((event) => event.kind === "warning")
          const message = warning !== undefined && warning.kind === "warning" ? warning.message : ""
          expect(message).toContain("eu")
          expect(message).toContain("en-US")
          expect(message).toContain("Browser for this workflow")
          await service.stop()
        } finally {
          await service.stop().catch(() => undefined)
          for (const page of attached) await page.context().browser()?.close().catch(() => undefined)
        }
      } finally {
        db.close()
        web.closeAllConnections()
        await new Promise<void>((resolve) => web.close(() => resolve()))
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )
})
