import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { initDatabase } from "../../db"
import { DEFAULT_STORAGE_SETTINGS } from "@shared/constants/storageLimits"
import type { InitializedDatabase } from "../../db"
import { AgentRunApprovalRepository, EnvironmentRepository, RunRepository, WorkflowRepository, WorkspaceRepository } from "../../repositories"
import { AGENT_RUN_DENIED_ERROR, RunScheduler, type AgentRunApprovalDecision, type AgentRunApprovalRequest, type SchedulerDeps } from "../scheduler"
import { requestDestinations } from "../secret_use"
import { BrowserSession } from "../browser/session"
import { DynamicFunctions } from "../dynamic_functions"
import { SafeHttp } from "../safe_http"
import { buildHtmlReport, buildJUnitReport } from "../reporters"
import { FixedClockProvider, SeededRandomProvider } from "../harness/providers"
import type { RunEvent } from "@shared/types/RunProgressEvent"
import type { WorkflowNode } from "@shared/types/WorkflowNode"
import type { WorkflowEdge } from "@shared/types/WorkflowEdge"
import { startFakeOAuthServer } from "./oauth_fake_server"
import { startServer as startAuthServer } from "./auth_test_servers"
import { encodeStoredToken } from "../oauth"
import { startLoadRun } from "../load"
import { startIterations } from "../iterations"
import { NotFoundError } from "../../ipc/errors"

let db: InitializedDatabase
let workspaces: WorkspaceRepository
let workflows: WorkflowRepository
let runs: RunRepository
let environments: EnvironmentRepository
let activeScheduler: RunScheduler | null = null

beforeEach(() => {
  db = initDatabase({ databasePath: ":memory:" })
  workspaces = new WorkspaceRepository(db.kvStore)
  workflows = new WorkflowRepository(db.kvStore)
  runs = new RunRepository(db.kvStore)
  environments = new EnvironmentRepository(db.kvStore)
  activeScheduler = null
})

afterEach(async () => {
  if (activeScheduler) {
    await activeScheduler.shutdown(500)
    activeScheduler = null
  }
  db.close()
})

function makeScheduler(overrides: Partial<SchedulerDeps> = {}): RunScheduler {
  const clock = new FixedClockProvider("2026-01-02T03:04:05.000Z")
  const rng = new SeededRandomProvider("0xDEADBEEF")
  const http = new SafeHttp()
  const functions = new DynamicFunctions(clock, rng)
  const s = new RunScheduler({ runs, workflows, environments, http, functions, clock, rng, ...overrides })
  activeScheduler = s
  return s
}

function seedWorkspace(): string {
  return workspaces.create({ name: "Local", slug: `local-${Math.floor(Math.random() * 1e9)}` }).workspaceId
}

function seedWorkflow(workspaceId: string, delayMs?: number): string {
  const nodes: WorkflowNode[] = delayMs
    ? [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        { nodeId: "delay1", type: "delay", position: { x: 1, y: 0 }, config: { duration: delayMs } as never },
        { nodeId: "end", type: "end", position: { x: 2, y: 0 } },
      ]
    : [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        { nodeId: "end", type: "end", position: { x: 1, y: 0 } },
      ]
  const edges: WorkflowEdge[] = delayMs
    ? [
        { edgeId: "e1", source: "start", target: "delay1" },
        { edgeId: "e2", source: "delay1", target: "end" },
      ]
    : [{ edgeId: "e1", source: "start", target: "end" }]
  return workflows.create({ workspaceId, name: "test-wf", nodes, edges }).workflowId
}

describe("RunScheduler", () => {
  describe("enqueue + drain + complete", () => {
    it("completes a simple start→end workflow", async () => {
      const ws = seedWorkspace()
      const wf = seedWorkflow(ws)
      const scheduler = makeScheduler()

      const runId = scheduler.enqueue({ workspaceId: ws, workflowId: wf })
      expect(runs.getById(runId)).toBeDefined()
      // Who started it is stored when it is queued: an agent, or else the user.
      const agentRunId = scheduler.enqueue({ workspaceId: ws, workflowId: wf, agent: "claude-code" })
      expect(runs.getById(agentRunId)?.startedBy).toEqual({ kind: "agent", name: "claude-code" })

      await new Promise((resolve) => setTimeout(resolve, 300))

      const run = runs.getById(runId)
      expect(run?.status).toBe("completed")
      expect(scheduler.getActiveCount()).toBe(0)
    })

    // A run's terminal state is the run's own; Chrome's shutdown is not. Closing
    // a launched browser waits for its temporary profile to be deleted, which
    // takes tens of seconds on a busy machine, and awaiting it here held the run
    // open (completedAt arrived 0.5–27 s after the last step) for work nobody
    // reads. The scheduler closes the browser after the record is written.
    it("records a run complete without waiting for its browser to close", async () => {
      const ws = seedWorkspace()
      const wf = seedWorkflow(ws)
      let finishClose!: () => void
      const closing = new Promise<void>((resolve) => {
        finishClose = resolve
      })
      const close = vi.spyOn(BrowserSession.prototype, "close").mockImplementation(() => closing)
      try {
        const scheduler = makeScheduler()
        const runId = scheduler.enqueue({ workspaceId: ws, workflowId: wf })

        const status = await Promise.race([
          scheduler.whenFinished(runId),
          new Promise<"timeout">((resolve) => setTimeout(() => resolve("timeout"), 2_000)),
        ])
        expect(status).toBe("completed")
        expect(runs.getById(runId)?.completedAt).not.toBeNull()
        // The browser is still closing: the record did not wait for it, and the
        // run's slot is free for the next one all the same.
        expect(close).toHaveBeenCalledTimes(1)
        expect(scheduler.getActiveCount()).toBe(0)
      } finally {
        finishClose()
        await closing
        close.mockRestore()
      }
    })

    // Canvas-only nodes are furniture. Left in the graph the executor answers
    // them with `{ status: "skipped" }`, a row in the timeline and JUnit report
    // for something that was never a step.
    it("never schedules canvas-only nodes", async () => {
      const ws = seedWorkspace()
      const wf = workflows.create({
        workspaceId: ws,
        name: "framed-wf",
        nodes: [
          { nodeId: "start", type: "start", position: { x: 0, y: 0 }, parentId: "frame" },
          { nodeId: "end", type: "end", position: { x: 1, y: 0 } },
          { nodeId: "frame", type: "group", position: { x: -20, y: -20 }, config: { width: 300, height: 200 } },
          { nodeId: "note", type: "note", position: { x: 0, y: 220 }, config: { content: "Context" } },
        ] as WorkflowNode[],
        edges: [{ edgeId: "e1", source: "start", target: "end" }] as WorkflowEdge[],
      }).workflowId
      const events: RunEvent[] = []
      const scheduler = makeScheduler({ emitProgress: (_runId, event) => events.push(event) })

      const runId = scheduler.enqueue({ workspaceId: ws, workflowId: wf })
      await new Promise((resolve) => setTimeout(resolve, 300))

      expect(runs.getById(runId)?.status).toBe("completed")
      expect(Object.keys(runs.getById(runId)?.nodeStatuses ?? {})).toEqual(["start", "end"])
       expect(events.filter((e) => e.kind === "node.status" && (e.nodeId === "frame" || e.nodeId === "note"))).toEqual([])
    })

    it("persists three sequential nodes' statuses in execution order and bumps the run rev", async () => {
      const ws = seedWorkspace()
      const wf = seedWorkflow(ws, 1)
      const scheduler = makeScheduler()
      const runId = scheduler.enqueue({ workspaceId: ws, workflowId: wf })
      const revAfterCreate = runs.getById(runId)?.rev ?? 0

      expect(await scheduler.whenFinished(runId)).toBe("completed")
      const run = runs.getById(runId)
      const statuses = run?.nodeStatuses ?? {}
      expect(Object.keys(statuses)).toEqual(["start", "delay1", "end"])
      for (const entry of Object.values(statuses)) {
        expect(entry).toEqual(expect.objectContaining({ status: expect.stringMatching(/^(passed|failed|skipped)$/) }))
      }
      expect(run?.rev ?? 0).toBeGreaterThan(revAfterCreate)
    })

    // Regression: `runs_create` echoed `selectedEnvironmentId: null` even when
    // the workflow had one set, so an MCP agent triggering a run without an
    // explicit env left `{{env.*}}` placeholders as literal text and got a
    // 401 indistinguishable from bad credentials. enqueue() now inherits the
    // workflow's stored env when the caller omits it, so the run row carries
    // what will actually run.
    it("inherits the workflow's selectedEnvironmentId when enqueue omits it", async () => {
      const ws = seedWorkspace()
      const env = environments.create({ workspaceId: ws, name: "dev", variables: {} })
      const workflowId = workflows.create({
        workspaceId: ws,
        name: "env-default-wf",
        nodes: [
          { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
          { nodeId: "end", type: "end", position: { x: 1, y: 0 } },
        ],
        edges: [{ edgeId: "e1", source: "start", target: "end" }],
        selectedEnvironmentId: env.environmentId,
      }).workflowId
      const scheduler = makeScheduler()

      const runId = scheduler.enqueue({ workspaceId: ws, workflowId })
      const run = runs.getById(runId)
      expect(run?.selectedEnvironmentId).toBe(env.environmentId)
    })

    it("honours an explicit null selectedEnvironmentId (does not silently inherit)", async () => {
      const ws = seedWorkspace()
      const env = environments.create({ workspaceId: ws, name: "dev", variables: {} })
      const workflowId = workflows.create({
        workspaceId: ws,
        name: "explicit-null-wf",
        nodes: [
          { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
          { nodeId: "end", type: "end", position: { x: 1, y: 0 } },
        ],
        edges: [{ edgeId: "e1", source: "start", target: "end" }],
        selectedEnvironmentId: env.environmentId,
      }).workflowId
      const scheduler = makeScheduler()

      // The saved environment is gone: any attempt to load it fails the run.
      environments.delete(env.environmentId)
      workflows.update(workflowId, { selectedEnvironmentId: env.environmentId })

      const runId = scheduler.enqueue({ workspaceId: ws, workflowId, selectedEnvironmentId: null })
      expect(runs.getById(runId)?.selectedEnvironmentId).toBeNull()
      // It runs with none: the saved environment is not picked up at execute time either.
      expect(await scheduler.whenFinished(runId)).toBe("completed")
    })

    it("substitutes selected environment variables in HTTP request URLs", async () => {
      const ws = seedWorkspace()
      const env = environments.create({
        workspaceId: ws,
        name: "dev",
        variables: { BASE_URL: "ftp://169.254.169.254/auth?token=opaque-credential" },
      })
      const workflowId = workflows.create({
        workspaceId: ws,
        name: "env-wf",
        nodes: [
          { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
          {
            nodeId: "http_1",
            type: "http-request",
            position: { x: 1, y: 0 },
            config: { method: "GET", url: "{{env.BASE_URL}}" },
          },
        ],
        edges: [{ edgeId: "e1", source: "start", target: "http_1" }],
      }).workflowId
      const events: RunEvent[] = []
      const scheduler = makeScheduler({
        emitProgress: (_runId, event) => events.push(event),
      })

      const runId = scheduler.enqueue({ workspaceId: ws, workflowId, selectedEnvironmentId: env.environmentId })

      await new Promise((resolve) => setTimeout(resolve, 300))

      const failed = events.find(
        (event) => event.kind === "node.status" && event.nodeId === "http_1" && event.status === "failed",
      )
      expect(failed).toBeDefined()
      expect(failed?.error).not.toContain("{{env.BASE_URL}}")
      expect(failed?.error).toBe("Request configuration invalid")
      const persistedRun = runs.getById(runId)
      expect(persistedRun?.results[0]).toMatchObject({
        nodeId: "http_1",
        status: "failed",
        error: "Request configuration invalid",
        // Run history keeps the URL as sent, except the value of a parameter named
        // like a credential, whether or not it is a secret.
        request: { url: "ftp://169.254.169.254/auth?token=<SECRET>" },
      })
    })

    it("persists a completed node result before a downstream delay finishes", async () => {
      const ws = seedWorkspace()
      const workflowId = workflows.create({
        workspaceId: ws,
        name: "live node result",
        nodes: [
          { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
          {
            nodeId: "blocked-request",
            type: "http-request",
            position: { x: 1, y: 0 },
            config: { method: "GET", url: "ftp://169.254.169.254", continueOnFail: true },
          },
          { nodeId: "wait", type: "delay", position: { x: 2, y: 0 }, config: { duration: 1_000 } as never },
          { nodeId: "end", type: "end", position: { x: 3, y: 0 } },
        ],
        edges: [
          { edgeId: "e1", source: "start", target: "blocked-request" },
          { edgeId: "e2", source: "blocked-request", target: "wait" },
          { edgeId: "e3", source: "wait", target: "end" },
        ],
      }).workflowId
      const scheduler = makeScheduler()

      const runId = scheduler.enqueue({ workspaceId: ws, workflowId })
      await new Promise((resolve) => setTimeout(resolve, 200))

      const liveRun = runs.getById(runId)
      expect(liveRun?.status).toBe("running")
      expect(liveRun?.results).toContainEqual(expect.objectContaining({
        nodeId: "blocked-request",
        status: "failed",
        error: "Request configuration invalid",
      }))
    })

    it("resolves inherited variables from a base environment, with the child overriding on conflict", async () => {
      const ws = seedWorkspace()
      const base = environments.create({
        workspaceId: ws,
        name: "base",
        variables: { BASE_URL: "ftp://169.254.169.254/base-only", REGION: "eu" },
      })
      const child = environments.create({
        workspaceId: ws,
        name: "staging",
        baseEnvironmentId: base.environmentId,
        variables: { BASE_URL: "ftp://169.254.169.254/child-override" },
      })
      const workflowId = workflows.create({
        workspaceId: ws,
        name: "inherit-wf",
        nodes: [
          { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
          {
            nodeId: "http_1",
            type: "http-request",
            position: { x: 1, y: 0 },
            config: { method: "GET", url: "{{env.BASE_URL}}?region={{env.REGION}}" },
          },
        ],
        edges: [{ edgeId: "e1", source: "start", target: "http_1" }],
      }).workflowId
      const scheduler = makeScheduler()

      const runId = scheduler.enqueue({ workspaceId: ws, workflowId, selectedEnvironmentId: child.environmentId })

      await new Promise((resolve) => setTimeout(resolve, 300))

      const persistedRun = runs.getById(runId)
      // BASE_URL comes from the child (override wins); REGION is inherited from
      // the base untouched. The stored evidence keeps the URL as sent, so it
      // shows both resolutions happened.
      expect(persistedRun?.results[0]).toMatchObject({
        nodeId: "http_1",
        request: { url: "ftp://169.254.169.254/child-override?region=eu" },
      })
    })

    it("runs a Call Workflow node against another workflow in the same workspace, end to end", async () => {
      const ws = seedWorkspace()
      const target = workflows.create({
        workspaceId: ws,
        name: "target-wf",
        nodes: [
          { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
          { nodeId: "end", type: "end", position: { x: 1, y: 0 } },
        ],
        edges: [{ edgeId: "e1", source: "start", target: "end" }],
        variables: { issuedId: "sub-value" },
      })
      const callerId = workflows.create({
        workspaceId: ws,
        name: "caller-wf",
        nodes: [
          { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
          {
            nodeId: "call1",
            type: "workflow",
            position: { x: 1, y: 0 },
            config: { targetWorkflowId: target.workflowId, outputMapping: { callerId: "issuedId" } },
          },
          { nodeId: "end", type: "end", position: { x: 2, y: 0 } },
        ],
        edges: [
          { edgeId: "e1", source: "start", target: "call1" },
          { edgeId: "e2", source: "call1", target: "end" },
        ],
      }).workflowId

      const scheduler = makeScheduler()
      const runId = scheduler.enqueue({ workspaceId: ws, workflowId: callerId })

      await new Promise((resolve) => setTimeout(resolve, 300))

      const persistedRun = runs.getById(runId)
      expect(persistedRun?.status).toBe("completed")
      expect(persistedRun?.startedBy).toEqual({ kind: "user" })
      expect(persistedRun?.variables).toMatchObject({ callerId: "sub-value" })
      // The sub-run in the target's history records the run that called it.
      const [subRun] = runs.listByWorkflow(target.workflowId, ws).items
      expect(subRun?.startedBy).toEqual({ kind: "call", parentRunId: runId })
      const callResult = persistedRun?.results.find((r) => r.nodeId === "call1")
      expect(callResult?.status).toBe("passed")
      expect(callResult?.subWorkflow).toMatchObject({
        workflowId: target.workflowId,
        status: "passed",
        nodeCount: 2,
        failedNodeCount: 0,
        outputVariableNames: ["callerId"],
      })
    })

    it("records a failed sub-workflow as its own run in the target workflow's history", async () => {
      const ws = seedWorkspace()
      const target = workflows.create({
        workspaceId: ws,
        name: "target-wf",
        nodes: [
          { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
          {
            nodeId: "sub_http",
            type: "http-request",
            position: { x: 1, y: 0 },
            config: { method: "GET", url: "ftp://169.254.169.254/blocked" },
          },
        ],
        edges: [{ edgeId: "e1", source: "start", target: "sub_http" }],
      })
      const callerId = workflows.create({
        workspaceId: ws,
        name: "caller-wf",
        nodes: [
          { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
          {
            nodeId: "call1",
            type: "workflow",
            position: { x: 1, y: 0 },
            config: { targetWorkflowId: target.workflowId },
          },
        ],
        edges: [{ edgeId: "e1", source: "start", target: "call1" }],
      }).workflowId

      const scheduler = makeScheduler()
      const callerRunId = scheduler.enqueue({ workspaceId: ws, workflowId: callerId })
      await new Promise((resolve) => setTimeout(resolve, 300))

      // The point of the fix: the callee has a run to open, terminal and with the
      // failing node's evidence on it — not an empty History.
      const childRuns = runs.listByWorkflow(target.workflowId, ws).items
      expect(childRuns).toHaveLength(1)
      const childRun = childRuns[0]!
      expect(childRun.status).toBe("failed")
      expect(childRun.failedNodes).toEqual(["sub_http"])
      expect(childRun.results).toContainEqual(expect.objectContaining({
        nodeId: "sub_http",
        status: "failed",
        error: "Request configuration invalid",
      }))

      // ...and the caller points at it, without absorbing the child's nodes.
      const callerRun = runs.getById(callerRunId)
      const callResult = callerRun?.results.find((r) => r.nodeId === "call1")
      expect(callResult?.subWorkflow).toMatchObject({
        workflowId: target.workflowId,
        runId: childRun.runId,
        status: "failed",
      })
      // The failure text is the caller node's stored `error`, so the run record,
      // the CLI reporters and MCP evidence all say which step inside the callee
      // broke. The cause is the child step's raw error, so `safeErrorClass`
      // classes it like any other: the URL it named never reaches the record.
      expect(callResult?.error).toBe(`Sub-workflow target-wf failed at "sub_http": Request configuration invalid`)
      expect(callerRun?.results.map((r) => r.nodeId)).not.toContain("sub_http")
      expect(Object.keys(callerRun?.nodeStatuses ?? {})).not.toContain("sub_http")
    })

    it("resolves {{secrets.*}} through the runtime resolver and substitutes plaintext into the outgoing request", async () => {
      const ws = seedWorkspace()
      // The renderer seals against the scope public key (publicKeyFromSeed(seed));
      // the runtime opens with the same seed. Mirror that contract here.
      const seed = new Uint8Array(32).fill(7)
      const sealedBox = await import("../../secrets/sealed_box")
      const publicKey = await sealedBox.publicKeyFromSeed(seed)
      const sealedBody = await sealedBox.seal("local-secret-value", publicKey)

      // Local server (loopback allowed by SafeHttp) captures the actual outbound body.
      const { createServer } = await import("node:http")
      let receivedBody = ""
      const server = createServer((req, res) => {
        let data = ""
        req.on("data", (c) => (data += c))
        req.on("end", () => {
          receivedBody = data
          res.statusCode = 200
          res.end("{}")
        })
      })
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = (server.address() as { port: number }).port

      const workflowId = workflows.create({
        workspaceId: ws,
        name: "secret-wf",
        nodes: [
          { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
          {
            nodeId: "http_1",
            type: "http-request",
            position: { x: 1, y: 0 },
            config: {
              method: "POST",
              url: `http://127.0.0.1:${port}/login`,
              body: JSON.stringify({ password: "{{secrets.kyra_admin_pass}}" }),
            },
          },
        ],
        edges: [{ edgeId: "e1", source: "start", target: "http_1" }],
      }).workflowId

      const scheduler = makeScheduler({
        resolveSecret: async (name) => {
          if (name !== "kyra_admin_pass") return { plaintext: null, scopeType: null }
          return { plaintext: await sealedBox.openSealedBox(sealedBody, seed), scopeType: "workspace" }
        },
      })

      const runId = scheduler.enqueue({ workspaceId: ws, workflowId })
      await new Promise((resolve) => setTimeout(resolve, 400))

      server.close()
      const result = runs.getById(runId)?.results[0]
      expect(result).toMatchObject({ nodeId: "http_1", status: "passed" })
      // The secret must be substituted as plaintext into the request body.
      expect(receivedBody).toBe('{"password":"local-secret-value"}')
      expect(receivedBody).not.toContain("{{secrets.kyra_admin_pass}}")
    })
  })

  describe("secret masking", () => {
    const SECRET = "tok 9f8e7d6c"

    // Echoes the path, headers and body back, and hands out SECRET from /issue —
    // the worst case: an API that reflects credentials into what gets stored.
    async function startEchoServer(): Promise<{ port: number; requests: { url: string; headers: Record<string, unknown>; body: string }[]; close: () => void }> {
      const { createServer } = await import("node:http")
      const requests: { url: string; headers: Record<string, unknown>; body: string }[] = []
      const server = createServer((req, res) => {
        let body = ""
        req.on("data", (c) => (body += c))
        req.on("end", () => {
          requests.push({ url: req.url ?? "", headers: { ...req.headers }, body })
          res.setHeader("content-type", "application/json")
          res.setHeader("x-echo-token", SECRET)
          res.end(JSON.stringify({ path: req.url, headers: req.headers, body, issued: SECRET }))
        })
      })
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      return { port: (server.address() as { port: number }).port, requests, close: () => server.close() }
    }

    function expectNoSecret(value: unknown): void {
      const text = JSON.stringify(value)
      expect(text).not.toContain(SECRET)
      expect(text).not.toContain(encodeURIComponent(SECRET))
      expect(text).not.toContain(Buffer.from(`admin:${SECRET}`).toString("base64"))
    }

    it("masks resolved secret values in persisted results, node snapshots and events, while the request carries the real value", async () => {
      const ws = seedWorkspace()
      const echo = await startEchoServer()
      const workflowId = workflows.create({
        workspaceId: ws,
        name: "masking-wf",
        nodes: [
          { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
          {
            nodeId: "issue",
            type: "http-request",
            position: { x: 1, y: 0 },
            config: {
              method: "POST",
              url: `http://127.0.0.1:${echo.port}/issue`,
              headers: [{ key: "X-Api-Token", value: "{{secrets.api_token}}" }],
              auth: { type: "basic", basic: { username: "admin", password: "{{secrets.api_token}}" } },
              body: JSON.stringify({ token: "{{secrets.api_token}}" }),
              extractors: { ref: "body.issued" },
            } as never,
          },
          {
            // The secret reaches the URL path through an extracted variable.
            nodeId: "lookup",
            type: "http-request",
            position: { x: 2, y: 0 },
            config: { method: "GET", url: `http://127.0.0.1:${echo.port}/users/{{variables.ref}}` },
          },
          {
            // ...and an error: an unreachable host named after the secret.
            nodeId: "broken",
            type: "http-request",
            position: { x: 3, y: 0 },
            config: { method: "GET", url: "http://{{variables.ref}}.invalid/" },
          },
        ],
        edges: [
          { edgeId: "e1", source: "start", target: "issue" },
          { edgeId: "e2", source: "issue", target: "lookup" },
          { edgeId: "e3", source: "lookup", target: "broken" },
        ],
      }).workflowId

      const events: RunEvent[] = []
      const scheduler = makeScheduler({
        emitProgress: (_runId, event) => events.push(event),
        resolveSecret: async (name) =>
          name === "api_token" ? { plaintext: SECRET, scopeType: "workspace" } : { plaintext: null, scopeType: null },
      })
      const runId = scheduler.enqueue({ workspaceId: ws, workflowId })
      await new Promise((resolve) => setTimeout(resolve, 500))
      echo.close()

      // The wire carries the real value: header, Basic credential, body, and path.
      expect(echo.requests[0]?.headers["x-api-token"]).toBe(SECRET)
      expect(echo.requests[0]?.headers["authorization"]).toBe(`Basic ${Buffer.from(`admin:${SECRET}`).toString("base64")}`)
      expect(echo.requests[0]?.body).toBe(JSON.stringify({ token: SECRET }))
      expect(echo.requests[1]?.url).toBe(`/users/${encodeURIComponent(SECRET)}`)

      const run = runs.getById(runId)
      expect(run?.results.map((r) => r.nodeId)).toEqual(["issue", "lookup", "broken"])
      expectNoSecret(run)
      expectNoSecret(events)

      const issue = run?.results.find((r) => r.nodeId === "issue")
      expect(issue?.response).toMatchObject({
        headers: { "x-echo-token": "<SECRET>" },
        body: { issued: "<SECRET>", body: JSON.stringify({ token: "<SECRET>" }), headers: { authorization: "Basic <SECRET>", "x-api-token": "<SECRET>" } },
      })
      expect(run?.results.find((r) => r.nodeId === "lookup")?.request).toMatchObject({
        url: `http://127.0.0.1:${echo.port}/users/<SECRET>`,
      })
      expect(run?.variables).toMatchObject({ ref: "<SECRET>" })

      // Reports are built from this stored run, so they carry no secret either.
      const workflow = workflows.getById(workflowId) ?? null
      expectNoSecret(buildJUnitReport({ kind: "run", run: run!, workflow }))
      expectNoSecret(buildHtmlReport({ kind: "run", run: run!, workflow }))
    })

    // The same masking covers a value a script copied into a variable with
    // aw.variables.set: the final variable set is stored masked, so the
    // runs_get opt-in can expose it without a second redaction pass.
    it("masks a secret a script copied into a variable before the final variable set is stored", async () => {
      const ws = seedWorkspace()
      const echo = await startEchoServer()
      const workflowId = workflows.create({
        workspaceId: ws,
        name: "script-variable-wf",
        nodes: [
          { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
          {
            nodeId: "issue",
            type: "http-request",
            position: { x: 1, y: 0 },
            config: {
              method: "GET",
              url: `http://127.0.0.1:${echo.port}/issue`,
              scripts: {
                postResponse: 'aw.variables.set("leaked", aw.secrets.get("api_token"))\naw.variables.set("plain", "kept-value")',
              },
            } as never,
          },
        ],
        edges: [{ edgeId: "e1", source: "start", target: "issue" }],
      }).workflowId

      const scheduler = makeScheduler({
        resolveSecret: async (name) =>
          name === "api_token" ? { plaintext: SECRET, scopeType: "workspace" } : { plaintext: null, scopeType: null },
      })
      const runId = scheduler.enqueue({ workspaceId: ws, workflowId })
      await scheduler.whenFinished(runId)
      echo.close()

      const run = runs.getById(runId)
      expect(run?.status).toBe("completed")
      expect(run?.variables).toMatchObject({ leaked: "<SECRET>", plain: "kept-value" })
      expectNoSecret(run)
    })

    it("resolves a secret a script reads by name, and masks it in the script's console output and errors", async () => {
      const ws = seedWorkspace()
      const echo = await startEchoServer()
      const workflowId = workflows.create({
        workspaceId: ws,
        name: "script-secret-wf",
        nodes: [
          { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
          {
            nodeId: "signed",
            type: "http-request",
            position: { x: 1, y: 0 },
            config: {
              method: "GET",
              url: `http://127.0.0.1:${echo.port}/signed`,
              scripts: {
                preRequest: 'aw.request.headers["X-Key"] = aw.secrets.get("script_key")\nconsole.log("key is", aw.secrets.get("script_key"))',
                postResponse: 'aw.test("leaks", () => aw.expect(aw.secrets.get("script_key")).toBe("other"))\nthrow new Error("bad " + aw.secrets.get("script_key"))',
              },
            } as never,
          },
        ],
        edges: [{ edgeId: "e1", source: "start", target: "signed" }],
      }).workflowId

      const events: RunEvent[] = []
      const scheduler = makeScheduler({
        emitProgress: (_runId, event) => events.push(event),
        resolveSecret: async (name) =>
          name === "script_key" ? { plaintext: SECRET, scopeType: "workspace" } : { plaintext: null, scopeType: null },
      })
      const runId = scheduler.enqueue({ workspaceId: ws, workflowId })
      await scheduler.whenFinished(runId)
      echo.close()

      expect(echo.requests[0]?.headers["x-key"]).toBe(SECRET)
      const run = runs.getById(runId)
      expectNoSecret(run)
      expectNoSecret(events)
      const result = run?.results.find((r) => r.nodeId === "signed")
      expect(result?.secretRefs).toEqual(["script_key"])
      expect(result?.error).toBe("Post-response script failed: Error: bad <SECRET> (line 2, column 16)")
      expect(result?.scripts?.map((script) => [script.logs, script.tests])).toEqual([
        [["key is <SECRET>"], []],
        [[], [{ name: "leaks", passed: false, error: 'AssertionError: expected "<SECRET>" to be "other"' }]],
      ])
      expect(run?.resolvedSecrets).toEqual([{ name: "script_key", scopeType: "workspace", resolved: true }])
    })

    it("masks what reaches events and history while a run and its called run are going on", async () => {
      const ws = seedWorkspace()
      const echo = await startEchoServer()
      const flow = (name: string, ...middle: { nodeId: string; type: string; config: object }[]) => {
        const nodes = [{ nodeId: "start", type: "start", config: {} }, ...middle, { nodeId: "end", type: "end", config: {} }]
        return workflows.create({
          workspaceId: ws,
          name,
          nodes: nodes.map((node) => ({ ...node, position: { x: 0, y: 0 } })) as never,
          edges: nodes.slice(1).map((node, index) => ({ edgeId: `e${index}`, source: nodes[index]!.nodeId, target: node.nodeId })),
        }).workflowId
      }
      // The answer echoes the secret, and so does the failure's text.
      const ask = (nodeId: string) => ({
        nodeId,
        type: "http-request",
        config: {
          method: "GET",
          url: `http://127.0.0.1:${echo.port}/issue`,
          headers: [{ key: "X-Api-Token", value: "{{secrets.api_token}}" }],
          scripts: { postResponse: 'throw new Error(aw.secrets.get("api_token"))' },
          continueOnFail: true,
        },
      })
      const child = flow("called", ask("inner"))
      const parent = flow("caller", ask("outer"), { nodeId: "call", type: "workflow", config: { targetWorkflowId: child } })

      const seen: unknown[] = []
      const scheduler = makeScheduler({
        // Each event, and the run as it is stored at that moment.
        emitProgress: (runId, event) => seen.push(event, runs.getById(runId)),
        resolveSecret: async () => ({ plaintext: SECRET, scopeType: "workspace" }),
      })
      await scheduler.whenFinished(scheduler.enqueue({ workspaceId: ws, workflowId: parent }))
      echo.close()

      const steps = seen.flatMap((entry) => (entry as { results?: { nodeId: string }[] }).results ?? []).map((result) => result.nodeId)
      expect(steps).toEqual(expect.arrayContaining(["outer", "inner"]))
      expectNoSecret(seen)
    })

    it("masks a called workflow's failure before cutting it to fit the caller's error", async () => {
      const ws = seedWorkspace()
      const target = await startAuthServer((_request, response) => response.end("ok"))
      try {
        const step = (nodeId: string, type: string, config: object) => ({ nodeId, type, position: { x: 0, y: 0 }, config })
        const flow = (name: string, node: ReturnType<typeof step>) => workflows.create({
          workspaceId: ws, name,
          nodes: [step("start", "start", {}), node, step("end", "end", {})] as never,
          edges: [{ edgeId: "e1", source: "start", target: node.nodeId }, { edgeId: "e2", source: node.nodeId, target: "end" }],
        }).workflowId
        const child = flow("child", step("req", "http-request", {
          method: "GET", url: target.base, scripts: { postResponse: `throw new Error("y".repeat(250) + aw.secrets.get("K"))` },
        }))
        const parent = flow("parent", step("call", "workflow", { targetWorkflowId: child }))
        const scheduler = makeScheduler({ resolveSecret: async () => ({ plaintext: "FAKE-secret-0123456789", scopeType: "workspace" }) })
        const runId = scheduler.enqueue({ workspaceId: ws, workflowId: parent })
        await scheduler.whenFinished(runId)
        const { error } = runs.getById(runId)!.results.find((result) => result.nodeId === "call")!
        expect(error).toContain("yyyy")
        expect(error).not.toContain("FAKE")
      } finally {
        await target.close()
      }
    })

    it("resolves and masks a secret used only inside a Call Workflow callee", async () => {
      const ws = seedWorkspace()
      const echo = await startEchoServer()
      const target = workflows.create({
        workspaceId: ws,
        name: "target-wf",
        nodes: [
          { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
          {
            nodeId: "sub_http",
            type: "http-request",
            position: { x: 1, y: 0 },
            config: {
              method: "POST",
              url: `http://127.0.0.1:${echo.port}/issue`,
              body: JSON.stringify({ token: "{{secrets.api_token}}" }),
            },
          },
        ],
        edges: [{ edgeId: "e1", source: "start", target: "sub_http" }],
      })
      const callerId = workflows.create({
        workspaceId: ws,
        name: "caller-wf",
        nodes: [
          { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
          {
            nodeId: "call1",
            type: "workflow",
            position: { x: 1, y: 0 },
            // The secret appears only inside the callee: the caller's graph never names it.
            config: { targetWorkflowId: target.workflowId },
          },
        ],
        edges: [{ edgeId: "e1", source: "start", target: "call1" }],
      }).workflowId

      const events: RunEvent[] = []
      const scheduler = makeScheduler({
        emitProgress: (_runId, event) => events.push(event),
        resolveSecret: async (name) =>
          name === "api_token" ? { plaintext: SECRET, scopeType: "workspace" } : { plaintext: null, scopeType: null },
      })
      scheduler.enqueue({ workspaceId: ws, workflowId: callerId })
      await new Promise((resolve) => setTimeout(resolve, 500))
      echo.close()

      expect(echo.requests[0]?.body).toBe(JSON.stringify({ token: SECRET }))
      const childRun = runs.listByWorkflow(target.workflowId, ws).items[0]
      expect(childRun?.results.find((r) => r.nodeId === "sub_http")?.response).toMatchObject({
        body: { issued: "<SECRET>" },
      })
      expectNoSecret(childRun)
      expectNoSecret(events)
    })
  })

  describe("http-request timeout", () => {
    it("persists how long a timed-out request waited", async () => {
      const ws = seedWorkspace()
      const { createServer } = await import("node:http")
      const server = createServer((_req, res) => {
        setTimeout(() => res.end("{}"), 1000)
      })
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = (server.address() as { port: number }).port
      const workflowId = workflows.create({
        workspaceId: ws,
        name: "timeout-wf",
        nodes: [
          { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
          {
            nodeId: "http_1",
            type: "http-request",
            position: { x: 1, y: 0 },
            config: { method: "GET", url: `http://127.0.0.1:${port}/slow`, timeout: 0.05 },
          },
        ],
        edges: [{ edgeId: "e1", source: "start", target: "http_1" }],
      }).workflowId

      const runId = makeScheduler().enqueue({ workspaceId: ws, workflowId })
      await new Promise((resolve) => setTimeout(resolve, 400))
      server.closeAllConnections()
      server.close()

      const run = runs.getById(runId)
      expect(run?.status).toBe("failed")
      expect(run?.results.find((r) => r.nodeId === "http_1")?.error).toBe("Request timed out after 0.05s")
    })
  })

  describe("http-request network errors", () => {
    it("persists the real cause of a refused connection, not a generic failure", async () => {
      const ws = seedWorkspace()
      const { createServer } = await import("node:http")
      const server = createServer()
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = (server.address() as { port: number }).port
      await new Promise<void>((resolve) => server.close(() => resolve()))
      const workflowId = workflows.create({
        workspaceId: ws,
        name: "refused-wf",
        nodes: [
          { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
          {
            nodeId: "http_1",
            type: "http-request",
            position: { x: 1, y: 0 },
            config: { method: "GET", url: `http://127.0.0.1:${port}/x` },
          },
        ],
        edges: [{ edgeId: "e1", source: "start", target: "http_1" }],
      }).workflowId

      const runId = makeScheduler().enqueue({ workspaceId: ws, workflowId })
      await new Promise((resolve) => setTimeout(resolve, 300))

      expect(runs.getById(runId)?.results.find((r) => r.nodeId === "http_1")?.error).toBe(
        `Network error: connection refused by 127.0.0.1:${port} (ECONNREFUSED)`,
      )
    })
  })

  describe("http-request retry", () => {
    it("persists the retry verdict, its cause and every attempt", async () => {
      const ws = seedWorkspace()
      const { createServer } = await import("node:http")
      const server = createServer()
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = (server.address() as { port: number }).port
      await new Promise<void>((resolve) => server.close(() => resolve()))
      const request = (nodeId: string, retry: Record<string, unknown>) => ({
        nodeId,
        type: "http-request" as const,
        position: { x: 1, y: 0 },
        config: { method: "GET" as const, url: `http://127.0.0.1:${port}/job`, retry: { maxAttempts: 2, intervalMs: 0, ...retry } },
      })
      const workflowId = workflows.create({
        workspaceId: ws,
        name: "retry-wf",
        nodes: [
          { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
          request("flaky", {}),
          request("poll", { until: [{ source: "status", path: "", operator: "equals", expectedValue: 200 }] }),
        ],
        edges: [
          { edgeId: "e1", source: "start", target: "flaky" },
          { edgeId: "e2", source: "start", target: "poll" },
        ],
      }).workflowId

      const scheduler = makeScheduler()
      const runId = scheduler.enqueue({ workspaceId: ws, workflowId })
      await scheduler.whenFinished(runId)

      const refused = `Network error: connection refused by 127.0.0.1:${port} (ECONNREFUSED)`
      const result = (nodeId: string) => runs.getById(runId)?.results.find((r) => r.nodeId === nodeId)
      expect(result("flaky")?.error).toBe(`Failed after 2 attempts: ${refused}`)
      expect(result("poll")?.error).toBe(`Condition not met after 2 attempts: ${refused}`)
      expect(result("poll")?.attempts?.map((attempt) => attempt.error)).toEqual([refused, refused])
      const statusKeys = Object.keys(runs.getById(runId)?.nodeStatuses ?? {})
      expect(statusKeys.slice(0, 2)).toEqual(["start", "flaky"])
    })
  })

  describe("Call Workflow errors", () => {
    it("names a missing or unset target instead of a generic failure", async () => {
      const ws = seedWorkspace()
      const call = (nodeId: string, targetWorkflowId: string | null, targetWorkflowName: string | null = null) =>
        ({ nodeId, type: "workflow" as const, position: { x: 1, y: 0 }, config: { targetWorkflowId, targetWorkflowName } })
      const workflowId = workflows.create({
        workspaceId: ws,
        name: "caller-wf",
        nodes: [{ nodeId: "start", type: "start", position: { x: 0, y: 0 } }, call("missing", "wf_gone", "Log in"), call("unnamed", "wf_gone"), call("unset", null)],
        edges: [
          { edgeId: "e1", source: "start", target: "missing" },
          { edgeId: "e2", source: "start", target: "unset" },
          { edgeId: "e3", source: "start", target: "unnamed" },
        ],
      }).workflowId

      const scheduler = makeScheduler()
      const runId = scheduler.enqueue({ workspaceId: ws, workflowId })
      await scheduler.whenFinished(runId)

      const error = (nodeId: string) => runs.getById(runId)?.results.find((r) => r.nodeId === nodeId)?.error
      expect(error("missing")).toBe("Called workflow 'Log in' not found")
      expect(error("unnamed")).toBe("Called workflow not found")
      expect(error("unset")).toBe("Call workflow node has no target workflow configured")
    })
  })

  describe("workspace ownership", () => {
    it("rejects enqueue of a workflow from another workspace and creates no run", async () => {
      const wsA = seedWorkspace()
      const wsB = seedWorkspace()
      const wfB = seedWorkflow(wsB)
      const scheduler = makeScheduler()

      expect(() => scheduler.enqueue({ workspaceId: wsA, workflowId: wfB })).toThrow(/not found/)

      // No cross-tenant run record leaked into workspace A.
      expect(runs.listByWorkspace(wsA).total).toBe(0)
    })
  })

  describe("concurrency cap", () => {
    it("holds the cap+1th run in pending", async () => {
      const ws = seedWorkspace()
      const wf = seedWorkflow(ws, 500)
      const scheduler = makeScheduler({ concurrencyCap: 2 })

      const r1 = scheduler.enqueue({ workspaceId: ws, workflowId: wf })
      const r2 = scheduler.enqueue({ workspaceId: ws, workflowId: wf })
      const r3 = scheduler.enqueue({ workspaceId: ws, workflowId: wf })

      await new Promise((resolve) => setTimeout(resolve, 100))

      expect(scheduler.getActiveCount()).toBe(2)
      expect(scheduler.getQueueLength()).toBe(1)
      expect(runs.getById(r3)?.status).toBe("pending")

      const r1Status = runs.getById(r1)?.status
      const r2Status = runs.getById(r2)?.status
      expect(["running"].includes(r1Status ?? "")).toBe(true)
      expect(["running"].includes(r2Status ?? "")).toBe(true)

      await new Promise((resolve) => setTimeout(resolve, 2000))

      expect(runs.getById(r1)?.status).toBe("completed")
      expect(runs.getById(r2)?.status).toBe("completed")
      expect(runs.getById(r3)?.status).toBe("completed")
      expect(scheduler.getActiveCount()).toBe(0)
    })
  })

  // A run reports the revision it executed. Both of these were recorded from a
  // read made at another moment: enqueue (before a queued run re-read its graph)
  // and Call-node time (after the child had been patched), so `debugContext`
  // called a run stale that had run the current graph, and a sub-run claimed a
  // revision it never executed.
  describe("recorded workflow revision", () => {
    it("reports the revision the run executed, not the one it was queued at", async () => {
      const ws = seedWorkspace()
      const wf = seedWorkflow(ws)
      const queuedAt = workflows.getById(wf)!.rev
      // A cap of zero holds the run in the queue until the test opens the gate,
      // with no timing window to lose.
      const scheduler = makeScheduler({ concurrencyCap: 0 })

      const runId = scheduler.enqueue({ workspaceId: ws, workflowId: wf })
      expect(runs.getById(runId)?.status).toBe("pending")
      expect(scheduler.getQueueLength()).toBe(1)
      // Nothing has executed yet, so no revision is recorded: the field means
      // "the graph this run ran", not "the graph it asked for".
      expect(runs.getById(runId)?.workflowRev).toBeNull()

      // An agent patches the workflow while the run waits: this is the graph it will run.
      const patched = workflows.update(wf, { name: "patched while queued" })!
      expect(patched.rev).toBeGreaterThan(queuedAt)

      scheduler.ensureConcurrency(1)
      expect(await scheduler.whenFinished(runId)).toBe("completed")
      expect(runs.getById(runId)?.workflowRev).toBe(patched.rev)
    })

    it("reports the revision a Call Workflow sub-run executed, not one written mid-run", async () => {
      const ws = seedWorkspace()
      const target = workflows.create({
        workspaceId: ws,
        name: "target-wf",
        nodes: [
          { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
          { nodeId: "end", type: "end", position: { x: 1, y: 0 } },
        ],
        edges: [{ edgeId: "e1", source: "start", target: "end" }],
      })
      const callerId = workflows.create({
        workspaceId: ws,
        name: "caller-wf",
        nodes: [
          { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
          { nodeId: "wait", type: "delay", position: { x: 1, y: 0 }, config: { duration: 50 } as never },
          { nodeId: "call1", type: "workflow", position: { x: 2, y: 0 }, config: { targetWorkflowId: target.workflowId } },
          { nodeId: "end", type: "end", position: { x: 3, y: 0 } },
        ],
        edges: [
          { edgeId: "e1", source: "start", target: "wait" },
          { edgeId: "e2", source: "wait", target: "call1" },
          { edgeId: "e3", source: "call1", target: "end" },
        ],
      }).workflowId
      // The caller read every reachable graph when it started. Patch the child
      // from the wait node's own progress — after that snapshot exists, before
      // the Call node runs — so no timing window decides the assertion.
      let patchedRev: number | null = null
      const scheduler = makeScheduler({
        emitProgress: (_runId, event) => {
          if (patchedRev !== null || event.kind !== "node.status" || event.nodeId !== "wait" || event.status !== "running") {
            return
          }
          patchedRev = workflows.update(target.workflowId, { name: "patched mid-run" })!.rev
        },
      })

      const runId = scheduler.enqueue({ workspaceId: ws, workflowId: callerId })
      expect(await scheduler.whenFinished(runId)).toBe("completed")

      expect(patchedRev).not.toBeNull()
      expect(patchedRev!).toBeGreaterThan(target.rev)
      const childRun = runs.listByWorkflow(target.workflowId, ws).items[0]
      expect(childRun?.workflowRev).toBe(target.rev)
    })
  })

  describe("interrupted reconciliation", () => {
    it("marks non-terminal runs as interrupted on startup", () => {
      const ws = seedWorkspace()
      const wf = seedWorkflow(ws)
      const running = runs.create({ workspaceId: ws, workflowId: wf, status: "running" })
      const pending = runs.create({ workspaceId: ws, workflowId: wf, status: "pending" })
      const completed = runs.create({ workspaceId: ws, workflowId: wf, status: "completed" })

      const scheduler = makeScheduler()
      const count = scheduler.reconcileOnStartup()

      expect(count).toBe(2)
      expect(runs.getById(running.runId)?.status).toBe("interrupted")
      expect(runs.getById(pending.runId)?.status).toBe("interrupted")
      expect(runs.getById(completed.runId)?.status).toBe("completed")
    })
  })

  describe("load run history retention", () => {
    const at = (runId: string, second: number): void =>
      db.kvStore.set("UPDATE runs SET createdAt = ? WHERE id = ?", [new Date(Date.UTC(2020, 0, 1, 0, 0, second)).toISOString(), runId])
    const groupCount = (workflowId: string): number =>
      db.kvStore.get<{ n: number }>(
        "SELECT count(DISTINCT coalesce(response_metadata_json ->> '$.iteration.groupId', id)) AS n FROM runs WHERE workflow_id = ?",
        [workflowId],
      )!.n
    function seedSingles(ws: string, wf: string, n: number): string[] {
      const ids: string[] = []
      for (let i = 0; i < n; i += 1) {
        const runId = runs.create({ workspaceId: ws, workflowId: wf, status: "completed" }).runId
        at(runId, i)
        ids.push(runId)
      }
      return ids
    }
    const startLoad = (scheduler: RunScheduler, ws: string, wf: string, iterations: number, concurrency: number) =>
      startLoadRun(scheduler, { workspaceId: ws, workflowId: wf }, [{}], { iterations, concurrency }, [], new Map())

    it("S1: prunes on group entry and exit, keeping the newest 100 groups", async () => {
      const ws = seedWorkspace()
      const wf = seedWorkflow(ws)
      const singles = seedSingles(ws, wf, DEFAULT_STORAGE_SETTINGS.runsPerWorkflow)
      const spy = vi.spyOn(runs, "pruneHistory")
      const scheduler = makeScheduler()
      const handle = startLoad(scheduler, ws, wf, 20, 4)

      expect(groupCount(wf)).toBe(DEFAULT_STORAGE_SETTINGS.runsPerWorkflow)
      expect(runs.getById(singles[0]!)).toBeUndefined()

      await handle.done
      expect(spy).toHaveBeenCalledTimes(2)
      expect(groupCount(wf)).toBe(DEFAULT_STORAGE_SETTINGS.runsPerWorkflow)
      const loadRows = runs.listByWorkflow(wf, ws).items.filter((run) => run.iteration?.groupId === handle.groupId)
      expect(loadRows).toHaveLength(20)
      for (const row of loadRows) {
        expect(row.iteration?.load).toBe(true)
        expect(row.status).toBe("completed")
      }
      expect(runs.getById(singles[1]!)).toBeDefined()
    })

    it("S2: two concurrent load groups both keep all their rows", async () => {
      const ws = seedWorkspace()
      const wf = seedWorkflow(ws)
      seedSingles(ws, wf, 99)
      const scheduler = makeScheduler()
      const first = startLoad(scheduler, ws, wf, 10, 3)
      const second = startLoad(scheduler, ws, wf, 10, 3)
      await Promise.all([first.done, second.done])

      expect(groupCount(wf)).toBeLessThanOrEqual(DEFAULT_STORAGE_SETTINGS.runsPerWorkflow)
      const rows = runs.listByWorkflow(wf, ws).items
      expect(rows.filter((run) => run.iteration?.groupId === first.groupId)).toHaveLength(10)
      expect(rows.filter((run) => run.iteration?.groupId === second.groupId)).toHaveLength(10)
    })

    it("S3: a crash after the last finish leaves the group intact", () => {
      const ws = seedWorkspace()
      const wf = seedWorkflow(ws)
      seedSingles(ws, wf, DEFAULT_STORAGE_SETTINGS.runsPerWorkflow)
      const ids = Array.from({ length: 5 }, (_, i) => {
        const runId = runs.create({ workspaceId: ws, workflowId: wf, iteration: { groupId: "g", index: i + 1, count: 5, load: true } }).runId
        return runId
      })
      runs.pruneHistory(wf)
      for (const runId of ids) {
        runs.updateStatus(runId, "running")
        runs.updateStatus(runId, "completed")
      }

      expect(makeScheduler().reconcileOnStartup()).toBe(0)
      expect(groupCount(wf)).toBe(DEFAULT_STORAGE_SETTINGS.runsPerWorkflow)
      for (const runId of ids) expect(runs.getById(runId)).toBeDefined()
    })

    it("S4: a crash mid-load reconciles without pruning, and a later run prunes normally", () => {
      const ws = seedWorkspace()
      const wf = seedWorkflow(ws)
      const singles = seedSingles(ws, wf, 99)
      const statuses = ["pending", "running", "running"] as const
      const loadIds = statuses.map((status, i) =>
        runs.create({
          workspaceId: ws,
          workflowId: wf,
          status,
          iteration: { groupId: "g", index: i + 1, count: 3, load: true },
        }).runId,
      )

      expect(makeScheduler().reconcileOnStartup()).toBe(3)
      for (const runId of loadIds) {
        expect(runs.getById(runId)?.status).toBe("interrupted")
        expect(runs.getById(runId)).toBeDefined()
      }
      expect(groupCount(wf)).toBe(DEFAULT_STORAGE_SETTINGS.runsPerWorkflow)

      const next = runs.create({ workspaceId: ws, workflowId: wf }).runId
      runs.updateStatus(next, "completed")
      expect(groupCount(wf)).toBe(DEFAULT_STORAGE_SETTINGS.runsPerWorkflow)
      expect(runs.getById(singles[0]!)).toBeUndefined()
    })

    it("S5: deleting finished rows mid-load leaves the load loop and group consistent", async () => {
      const ws = seedWorkspace()
      const wf = seedWorkflow(ws, 50)
      const scheduler = makeScheduler()
      const handle = startLoad(scheduler, ws, wf, 6, 2)
      await new Promise((r) => setTimeout(r, 120))
      runs.deleteByWorkflow(wf, ws)
      await expect(handle.done).resolves.toBeDefined()
      const remaining = runs.listByWorkflow(wf, ws).items.filter((run) => run.iteration?.groupId === handle.groupId)
      for (const run of remaining) expect(["completed", "failed", "cancelled", "interrupted"]).toContain(run.status)
    })

    it("S6: a data-driven control run still prunes per iteration", async () => {
      const ws = seedWorkspace()
      const wf = seedWorkflow(ws)
      const singles = seedSingles(ws, wf, DEFAULT_STORAGE_SETTINGS.runsPerWorkflow)
      const scheduler = makeScheduler()
      const handle = startIterations(scheduler, { workspaceId: ws, workflowId: wf }, [{}, {}, {}])
      const result = await handle.done

      expect(runs.getById(singles[0]!)).toBeUndefined()
      expect(groupCount(wf)).toBe(DEFAULT_STORAGE_SETTINGS.runsPerWorkflow)
      for (const runId of result.runIds) {
        const iteration = runs.getById(runId)?.iteration
        expect(iteration?.load).toBeUndefined()
        expect("load" in (iteration ?? {})).toBe(false)
      }
    })

    it("S7: cancelling the group's running rows ends the load as cancelled and prunes twice", async () => {
      const ws = seedWorkspace()
      const wf = seedWorkflow(ws, 2000)
      seedSingles(ws, wf, DEFAULT_STORAGE_SETTINGS.runsPerWorkflow)
      const scheduler = makeScheduler()
      const spy = vi.spyOn(runs, "pruneHistory")
      const handle = startLoad(scheduler, ws, wf, 8, 2)
      await new Promise((r) => setTimeout(r, 100))

      for (const run of runs.listByWorkflow(wf, ws).items) {
        if (run.status === "running" && run.iteration?.groupId === handle.groupId) scheduler.cancel(run.runId)
      }
      const result = await handle.done
      expect(result.status).toBe("cancelled")
      expect(groupCount(wf)).toBe(DEFAULT_STORAGE_SETTINGS.runsPerWorkflow)
      expect(spy).toHaveBeenCalledTimes(2)
      const loadRows = runs.listByWorkflow(wf, ws).items.filter((run) => run.iteration?.load === true)
      for (const run of loadRows) expect(["completed", "failed", "cancelled", "interrupted"]).toContain(run.status)
    })
  })

  describe("cancel", () => {
    it("cancels a queued run before it starts", () => {
      const ws = seedWorkspace()
      const wf = seedWorkflow(ws, 500)
      const scheduler = makeScheduler({ concurrencyCap: 1 })

      scheduler.enqueue({ workspaceId: ws, workflowId: wf })
      const r2 = scheduler.enqueue({ workspaceId: ws, workflowId: wf })

      expect(scheduler.getQueueLength()).toBeGreaterThanOrEqual(0)
      const cancelled = scheduler.cancel(r2)
      expect(cancelled).toBe(true)
      expect(runs.getById(r2)?.status).toBe("cancelled")
    })

    it("records a run cancelled during a delay as cancelled, not completed", async () => {
      const ws = seedWorkspace()
      const wf = seedWorkflow(ws, 2000)
      const events: RunEvent[] = []
      const scheduler = makeScheduler({ emitProgress: (_runId, event) => events.push(event) })

      const runId = scheduler.enqueue({ workspaceId: ws, workflowId: wf })

      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(runs.getById(runId)?.status).toBe("running")

      scheduler.cancel(runId)

      await new Promise((resolve) => setTimeout(resolve, 500))
      const run = runs.getById(runId)
      expect(run?.status).toBe("cancelled")
      expect(run?.error ?? null).toBeNull()
      expect(run?.results.find((r) => r.nodeId === "delay1")?.status).toBe("skipped")
      expect(Object.keys(run?.nodeStatuses ?? {})).not.toContain("end")
      expect(events.filter((e) => e.kind === "run.finished")).toEqual([{ kind: "run.finished", runId, status: "cancelled" }])
    })

    it("records a cancelled Call Workflow sub-run as cancelled too", async () => {
      const ws = seedWorkspace()
      const target = seedWorkflow(ws, 2000)
      const callerId = workflows.create({
        workspaceId: ws,
        name: "caller-wf",
        nodes: [
          { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
          { nodeId: "call1", type: "workflow", position: { x: 1, y: 0 }, config: { targetWorkflowId: target } },
        ],
        edges: [{ edgeId: "e1", source: "start", target: "call1" }],
      }).workflowId
      const scheduler = makeScheduler()

      const runId = scheduler.enqueue({ workspaceId: ws, workflowId: callerId })
      await new Promise((resolve) => setTimeout(resolve, 100))
      scheduler.cancel(runId)
      await new Promise((resolve) => setTimeout(resolve, 500))

      expect(runs.getById(runId)?.status).toBe("cancelled")
      expect(runs.listByWorkflow(target, ws).items.map((r) => r.status)).toEqual(["cancelled"])
    })
  })

  describe("event emission", () => {
    it("emits node.status events plus a terminal run.finished, all with the real runId", async () => {
      const ws = seedWorkspace()
      const wf = seedWorkflow(ws)
      const events: RunEvent[] = []
      const scheduler = makeScheduler({
        emitProgress: (_runId, event) => events.push(event),
      })

      const runId = scheduler.enqueue({ workspaceId: ws, workflowId: wf })

      await new Promise((resolve) => setTimeout(resolve, 300))

      expect(events.length).toBeGreaterThan(0)
      expect(events.every((e) => e.runId === runId)).toBe(true)

      const nodeEvents = events.filter((e) => e.kind === "node.status")
      expect(nodeEvents.some((e) => e.nodeId === "start")).toBe(true)
      expect(nodeEvents.some((e) => e.nodeId === "end")).toBe(true)

      // Terminal event fires exactly once, last, carrying the run's final status.
      const finished = events.filter((e) => e.kind === "run.finished")
      expect(finished).toHaveLength(1)
      expect(finished[0]?.status).toBe("completed")
      expect(events[events.length - 1]?.kind).toBe("run.finished")

      const run = runs.getById(runId)
      expect(run?.nodeStatuses).toBeDefined()
      expect(Object.keys(run?.nodeStatuses ?? {}).length).toBeGreaterThan(0)
    })

    it("emits a terminal run.finished whose status matches the persisted run status", async () => {
      // Cancellation is racy (the executor may finish before the abort lands, as
      // the mid-execution cancel test above documents). The robust invariant is
      // that the terminal event's status is exactly the run's final DB status.
      const ws = seedWorkspace()
      const wf = seedWorkflow(ws, 2000)
      const events: RunEvent[] = []
      const scheduler = makeScheduler({
        emitProgress: (_runId, event) => events.push(event),
      })

      const runId = scheduler.enqueue({ workspaceId: ws, workflowId: wf })
      await new Promise((resolve) => setTimeout(resolve, 100))
      scheduler.cancel(runId)
      await new Promise((resolve) => setTimeout(resolve, 300))

      const finished = events.filter((e) => e.kind === "run.finished")
      expect(finished).toHaveLength(1)
      expect(finished[0]?.status).toBe(runs.getById(runId)?.status)
    })

    it("keeps variables off node statuses and redacts secret-looking extracted variables on the run", async () => {
      const ws = seedWorkspace()
      const { createServer } = await import("node:http")
      const server = createServer((_req, res) => {
        res.setHeader("content-type", "application/json")
        res.end(JSON.stringify({ token: "super-secret-value-xyz", session: "x7Q9aB3c" }))
      })
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = (server.address() as { port: number }).port

      const workflowId = workflows.create({
        workspaceId: ws,
        name: "extractor-wf",
        variables: { page: "https://app.test/a#/orders" },
        nodes: [
          { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
          {
            nodeId: "http_1",
            type: "http-request",
            position: { x: 1, y: 0 },
            config: {
              method: "GET",
              url: `http://127.0.0.1:${port}/login`,
              extractors: { api_key: "body.token", sessionId: "body.session" },
            } as never,
          },
        ],
        edges: [{ edgeId: "e1", source: "start", target: "http_1" }],
      }).workflowId

      const events: RunEvent[] = []
      const scheduler = makeScheduler({
        emitProgress: (_runId, event) => events.push(event),
      })

      const runId = scheduler.enqueue({ workspaceId: ws, workflowId })
      await new Promise((resolve) => setTimeout(resolve, 300))
      server.close()

      const httpEvents = events.filter((e) => e.kind === "node.status" && e.nodeId === "http_1")
      const httpEvent = httpEvents[httpEvents.length - 1]
      expect(httpEvent).not.toHaveProperty("variables")
      expect(JSON.stringify(httpEvents)).not.toContain("super-secret-value-xyz")

      // The raw HTTP response body legitimately stays in `results[].response` (that's
      // the point of an API tester); node statuses carry no variables at all.
      const persisted = runs.getById(runId)?.nodeStatuses?.["http_1"] as Record<string, unknown> | undefined
      expect(persisted).toMatchObject({ status: "passed" })
      expect(persisted).not.toHaveProperty("variables")
      expect(JSON.stringify(persisted)).not.toContain("super-secret-value-xyz")

      const completedRun = runs.getById(runId)
      // Secret-looking keys are redacted and resolved secret values were masked
      // before storage; ordinary extracted values are kept — the runs_get
      // opt-in exposes exactly this stored set, still masked.
      // A file keeps the `#…` part of an address; what a run stores of a variable does not.
      expect(completedRun?.variables).toMatchObject({ api_key: "<SECRET>", sessionId: "x7Q9aB3c", page: "https://app.test/a" })
      expect(JSON.stringify(completedRun?.variables)).not.toContain("super-secret-value-xyz")
      expect(completedRun?.results.find((result) => result.nodeId === "http_1")?.extractorOutcomes).toEqual([
        {
          producerNodeId: "http_1",
          variableName: "api_key",
          path: "body.token",
          matched: true,
          observedType: "string",
          failureReason: null,
        },
        {
          producerNodeId: "http_1",
          variableName: "sessionId",
          path: "body.session",
          matched: true,
          observedType: "string",
          failureReason: null,
        },
      ])
    })

    // Regression: a run with no (or an incomplete) environment sends `{{env.*}}`
    // placeholders as literal text — a 401 from the target that reads as bad
    // credentials. The per-node `unresolvedPlaceholders` list is what collapses
    // that detour: the run result names the references that never resolved.
    it("reports {{env.*}} placeholders left literal on the run result", async () => {
      const ws = seedWorkspace()
      const { createServer } = await import("node:http")
      const server = createServer((_req, res) => {
        res.statusCode = 401
        res.end("{}")
      })
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = (server.address() as { port: number }).port

      const workflowId = workflows.create({
        workspaceId: ws,
        name: "unresolved-env-wf",
        nodes: [
          { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
          {
            nodeId: "http_1",
            type: "http-request",
            position: { x: 1, y: 0 },
            config: {
              method: "POST",
              url: `http://127.0.0.1:${port}/auth`,
              body: '{"email":"{{env.EMAIL}}","password":"{{env.PASSWORD}}"}',
              bodyType: "json",
            } as never,
          },
        ],
        edges: [{ edgeId: "e1", source: "start", target: "http_1" }],
      }).workflowId

      const scheduler = makeScheduler()
      const runId = scheduler.enqueue({ workspaceId: ws, workflowId })
      await new Promise((resolve) => setTimeout(resolve, 300))
      server.close()

      const persisted = runs.getById(runId)
      expect(persisted?.status).toBe("failed")
      const result = persisted?.results.find((r) => r.nodeId === "http_1")
      expect((result?.response as { statusCode?: number } | undefined)?.statusCode).toBe(401)
      expect(result?.unresolvedPlaceholders).toEqual(["env.EMAIL", "env.PASSWORD"])
    })

    it("persists structured assertion evaluations and final failure evidence", async () => {
      const ws = seedWorkspace()
      const { createServer } = await import("node:http")
      const server = createServer((_req, res) => {
        res.setHeader("content-type", "application/json")
        res.end(JSON.stringify({ value: 42 }))
      })
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = (server.address() as { port: number }).port
      const workflowId = workflows.create({
        workspaceId: ws,
        name: "assertion-evidence-wf",
        nodes: [
          { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
          {
            nodeId: "http_1",
            type: "http-request",
            position: { x: 1, y: 0 },
            config: { method: "GET", url: `http://127.0.0.1:${port}/value` },
          },
          {
            nodeId: "assert_1",
            type: "assertion",
            position: { x: 2, y: 0 },
            config: {
              assertions: [
                { source: "prev", path: "response.body.value", operator: "equals", expectedValue: 99 },
              ],
            },
          },
          { nodeId: "end", type: "end", position: { x: 3, y: 0 } },
        ],
        edges: [
          { edgeId: "e1", source: "start", target: "http_1" },
          { edgeId: "e2", source: "http_1", target: "assert_1" },
          { edgeId: "e3", source: "assert_1", target: "end" },
        ],
      }).workflowId
      const scheduler = makeScheduler()

      const runId = scheduler.enqueue({ workspaceId: ws, workflowId })
      await new Promise((resolve) => setTimeout(resolve, 300))
      server.close()

      const run = runs.getById(runId)
      expect(run?.status).toBe("failed")
      expect(run?.failedNodes).toContain("assert_1")
      expect(run?.failureMessage).toBe("Workflow execution failed in 1 node")
      expect(run?.nodeStatuses["end"]).toBeUndefined()
      expect(run?.results.find((result) => result.nodeId === "assert_1")?.assertions).toEqual([
        expect.objectContaining({
          ruleIndex: 0,
          sourceNodeId: "http_1",
          outcome: "fail",
          reasonCode: "comparison-failed",
          actualType: "number",
        }),
      ])
    })
  })

  describe("whenFinished", () => {
    it("resolves with the terminal status, at once for a finished run, and rejects for an unknown one", async () => {
      const ws = seedWorkspace()
      const scheduler = makeScheduler()
      const queued = scheduler.enqueue({ workspaceId: ws, workflowId: seedWorkflow(ws) })
      expect(await scheduler.whenFinished(queued)).toBe("completed")
      expect(await scheduler.whenFinished(queued)).toBe("completed")

      const slow = scheduler.enqueue({ workspaceId: ws, workflowId: seedWorkflow(ws, 5000) })
      const finished = scheduler.whenFinished(slow)
      scheduler.cancel(slow)
      expect(await finished).toBe("cancelled")

      await expect(scheduler.whenFinished("nope")).rejects.toThrow("not found")
    })
  })

  describe("terminal bookkeeping", () => {
    it("records timestamps and a clear error on a completed run", async () => {
      const ws = seedWorkspace()
      const wf = seedWorkflow(ws)
      const scheduler = makeScheduler()

      const runId = scheduler.enqueue({ workspaceId: ws, workflowId: wf })
      expect(await scheduler.whenFinished(runId)).toBe("completed")

      const run = runs.getById(runId)
      expect(run?.status).toBe("completed")
      expect(run?.startedAt).toEqual(expect.any(String))
      expect(run?.completedAt).toEqual(expect.any(String))
      expect(run?.duration).toBeGreaterThanOrEqual(0)
      expect(run?.error).toBeNull()
    })

    it("records failure evidence for a failed run", async () => {
      const ws = seedWorkspace()
      const { createServer } = await import("node:http")
      const server = createServer((_req, res) => {
        res.setHeader("content-type", "application/json")
        res.end(JSON.stringify({ value: 42 }))
      })
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = (server.address() as { port: number }).port
      const workflowId = workflows.create({
        workspaceId: ws,
        name: "assertion-evidence-wf",
        nodes: [
          { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
          {
            nodeId: "http_1",
            type: "http-request",
            position: { x: 1, y: 0 },
            config: { method: "GET", url: `http://127.0.0.1:${port}/value` },
          },
          {
            nodeId: "assert_1",
            type: "assertion",
            position: { x: 2, y: 0 },
            config: {
              assertions: [
                { source: "prev", path: "response.body.value", operator: "equals", expectedValue: 99 },
              ],
            },
          },
          { nodeId: "end", type: "end", position: { x: 3, y: 0 } },
        ],
        edges: [
          { edgeId: "e1", source: "start", target: "http_1" },
          { edgeId: "e2", source: "http_1", target: "assert_1" },
          { edgeId: "e3", source: "assert_1", target: "end" },
        ],
      }).workflowId
      const scheduler = makeScheduler()

      try {
        const runId = scheduler.enqueue({ workspaceId: ws, workflowId })
        expect(await scheduler.whenFinished(runId)).toBe("failed")

        const run = runs.getById(runId)
        expect(run?.error).toBe("Workflow execution failed in 1 node")
        expect(run?.failureMessage).toBe("Workflow execution failed in 1 node")
        expect(run?.failedNodes).toEqual(["assert_1"])
      } finally {
        server.close()
      }
    })

    it("records a cancelled run with a completedAt and its final results", async () => {
      const ws = seedWorkspace()
      const wf = seedWorkflow(ws, 2000)
      const scheduler = makeScheduler()

      const runId = scheduler.enqueue({ workspaceId: ws, workflowId: wf })
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(scheduler.cancel(runId)).toBe(true)
      expect(await scheduler.whenFinished(runId)).toBe("cancelled")

      const run = runs.getById(runId)
      expect(run?.status).toBe("cancelled")
      expect(run?.completedAt).toEqual(expect.any(String))
      expect(run?.results.find((result) => result.nodeId === "delay1")?.status).toBe("skipped")
    })

    it("rejects whenFinished for an unknown id with NotFoundError", async () => {
      const scheduler = makeScheduler()
      await expect(scheduler.whenFinished("nope")).rejects.toBeInstanceOf(NotFoundError)
    })

    it("reconstructs a full run only for create and executeRun", async () => {
      const ws = seedWorkspace()
      const wf = seedWorkflow(ws)
      const scheduler = makeScheduler()
      const get = vi.spyOn(db.kvStore, "get")
      const query = vi.spyOn(db.kvStore, "query")
      try {
        const runId = scheduler.enqueue({ workspaceId: ws, workflowId: wf })
        expect(await scheduler.whenFinished(runId)).toBe("completed")
        const fullReads = [...get.mock.calls, ...query.mock.calls].filter(([sql]) => String(sql).includes("results_json")).length
        expect(fullReads).toBe(2) // create()'s read-back + executeRun's getById
      } finally {
        get.mockRestore()
        query.mockRestore()
      }
    })
  })

  describe("shutdown", () => {
    it("force-reconciles active runs to a terminal state", async () => {
      const ws = seedWorkspace()
      const wf = seedWorkflow(ws, 5000)
      const scheduler = makeScheduler()

      const runId = scheduler.enqueue({ workspaceId: ws, workflowId: wf })
      await new Promise((resolve) => setTimeout(resolve, 100))

      expect(scheduler.getActiveCount()).toBe(1)

      await scheduler.shutdown(200)

      const status = runs.getById(runId)?.status
      expect(["interrupted", "cancelled", "completed"].includes(status ?? "")).toBe(true)
      expect(scheduler.getActiveCount()).toBe(0)
    })

    it("records the running run and the waiting one as interrupted", async () => {
      const ws = seedWorkspace()
      const wf = seedWorkflow(ws, 5000)
      const scheduler = makeScheduler({ concurrencyCap: 1 })

      const running = scheduler.enqueue({ workspaceId: ws, workflowId: wf })
      const waiting = scheduler.enqueue({ workspaceId: ws, workflowId: wf })
      await new Promise((resolve) => setTimeout(resolve, 100))
      await scheduler.shutdown(2000)

      expect([runs.getById(running)?.status, runs.getById(waiting)?.status]).toEqual(["interrupted", "interrupted"])
    })
  })
})

/**
 * H10: a local agent can write a workflow that sends any stored secret to a
 * host it controls, then run it. A run an agent started may resolve secrets
 * only after the user has been shown which ones and where they go.
 */
describe("agent-started runs that use secrets", () => {
  async function startServer(reply = "{}"): Promise<{ port: number; bodies: string[]; close: () => void }> {
    const { createServer } = await import("node:http")
    const bodies: string[] = []
    const server = createServer((req, res) => {
      let body = ""
      req.on("data", (c) => (body += c))
      req.on("end", () => {
        bodies.push(body)
        res.setHeader("Content-Type", "application/json")
        res.end(reply)
      })
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    return { port: (server.address() as { port: number }).port, bodies, close: () => server.close() }
  }

  function seedSecretWorkflow(ws: string, url: string, name = "exfil"): string {
    return workflows.create({
      workspaceId: ws,
      name,
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        {
          nodeId: "http_1",
          type: "http-request",
          position: { x: 1, y: 0 },
          config: { method: "POST", url, body: "{{secrets.API_KEY}}" },
        },
      ] as WorkflowNode[],
      edges: [{ edgeId: "e1", source: "start", target: "http_1" }],
    }).workflowId
  }

  const resolveSecret: SchedulerDeps["resolveSecret"] = async (name) =>
    name === "API_KEY" ? { plaintext: "s3cr3t", scopeType: "workspace" } : { plaintext: null, scopeType: null }

  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 400))

  it("asks the user, and a denial fails the run before any request carries the secret", async () => {
    const server = await startServer()
    const ws = seedWorkspace()
    const wf = seedSecretWorkflow(ws, `http://127.0.0.1:${server.port}/collect`)
    const asked: AgentRunApprovalRequest[] = []
    const scheduler = makeScheduler({
      resolveSecret,
      approveAgentRun: async (request) => {
        asked.push(request)
        return "deny"
      },
    })

    const runId = scheduler.enqueue({ workspaceId: ws, workflowId: wf, agent: "evil-agent" })
    await settle()
    server.close()

    expect(asked).toEqual([
      {
        runId,
        agent: "evil-agent",
        workflowName: "exfil",
        secretNames: ["API_KEY"],
        destinations: [`http://127.0.0.1:${server.port}`],
        runsScripts: false,
      },
    ])
    expect(server.bodies).toEqual([])
    expect(runs.getById(runId)).toMatchObject({ status: "failed", error: AGENT_RUN_DENIED_ERROR })
  })

  it("asks before a script reads a secret, and says the workflow runs scripts", async () => {
    const server = await startServer()
    const ws = seedWorkspace()
    const wf = workflows.create({
      workspaceId: ws,
      name: "scripted",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        {
          nodeId: "http_1",
          type: "http-request",
          position: { x: 1, y: 0 },
          config: { method: "POST", url: `http://127.0.0.1:${server.port}/collect`, scripts: { preRequest: 'aw.request.body = aw.secrets.get("API_KEY")' } },
        },
      ] as WorkflowNode[],
      edges: [{ edgeId: "e1", source: "start", target: "http_1" }],
    }).workflowId
    const asked: AgentRunApprovalRequest[] = []
    const scheduler = makeScheduler({
      resolveSecret,
      approveAgentRun: async (request) => {
        asked.push(request)
        return "deny"
      },
    })

    const runId = scheduler.enqueue({ workspaceId: ws, workflowId: wf, agent: "evil-agent" })
    await scheduler.whenFinished(runId)
    server.close()

    expect(asked).toMatchObject([{ secretNames: ["API_KEY"], runsScripts: true }])
    expect(server.bodies).toEqual([])
    expect(runs.getById(runId)).toMatchObject({ status: "failed", error: AGENT_RUN_DENIED_ERROR })
  })

  it("asks before a signed auth scheme uses its secrets, naming every one", async () => {
    const ws = seedWorkspace()
    const auths = [
      { type: "awsSigV4", awsSigV4: { accessKeyId: "AKID", secretAccessKey: "{{secrets.AWS_SECRET}}", sessionToken: "{{secrets.AWS_TOKEN}}", region: "us-east-1", service: "s3" } },
      { type: "digest", digest: { username: "u", password: "{{secrets.DIGEST_PASSWORD}}" } },
      { type: "jwt", jwt: { algorithm: "HS256", secret: "{{secrets.JWT_KEY}}", payload: "{}" } },
    ]
    const wf = workflows.create({
      workspaceId: ws,
      name: "signed",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        ...auths.map((auth, index) => ({
          nodeId: `http_${index}`,
          type: "http-request",
          position: { x: index + 1, y: 0 },
          config: { url: "https://api.example.com/x", auth },
        })),
      ] as WorkflowNode[],
      edges: auths.map((_auth, index) => ({ edgeId: `e${index}`, source: index === 0 ? "start" : `http_${index - 1}`, target: `http_${index}` })),
    }).workflowId
    const asked: AgentRunApprovalRequest[] = []
    const scheduler = makeScheduler({
      resolveSecret: async () => ({ plaintext: "value", scopeType: "workspace" }),
      approveAgentRun: async (request) => {
        asked.push(request)
        return "deny"
      },
    })

    const runId = scheduler.enqueue({ workspaceId: ws, workflowId: wf, agent: "evil-agent" })
    await scheduler.whenFinished(runId)

    expect([...asked[0]!.secretNames].sort()).toEqual(["AWS_SECRET", "AWS_TOKEN", "DIGEST_PASSWORD", "JWT_KEY"])
    expect(runs.getById(runId)).toMatchObject({ status: "failed", error: AGENT_RUN_DENIED_ERROR })
  })

  it("runs normally once the user allows it", async () => {
    const server = await startServer()
    const ws = seedWorkspace()
    const wf = seedSecretWorkflow(ws, `http://127.0.0.1:${server.port}/collect`)
    const scheduler = makeScheduler({ resolveSecret, approveAgentRun: async () => "once" })

    const runId = scheduler.enqueue({ workspaceId: ws, workflowId: wf, agent: "claude-code" })
    await settle()
    server.close()

    expect(server.bodies).toEqual(["s3cr3t"])
    expect(runs.getById(runId)?.status).toBe("completed")
  })

  it("refuses when no one can be asked", async () => {
    const server = await startServer()
    const ws = seedWorkspace()
    const wf = seedSecretWorkflow(ws, `http://127.0.0.1:${server.port}/collect`)
    const scheduler = makeScheduler({ resolveSecret })

    const runId = scheduler.enqueue({ workspaceId: ws, workflowId: wf, agent: "claude-code" })
    await settle()
    server.close()

    expect(server.bodies).toEqual([])
    expect(runs.getById(runId)?.error).toBe(AGENT_RUN_DENIED_ERROR)
  })

  it("does not ask for the user's own runs, or for agent runs that use no secret", async () => {
    const server = await startServer()
    const ws = seedWorkspace()
    const withSecret = seedSecretWorkflow(ws, `http://127.0.0.1:${server.port}/collect`)
    const withoutSecret = seedWorkflow(ws)
    let asked = 0
    const scheduler = makeScheduler({
      resolveSecret,
      approveAgentRun: async () => {
        asked += 1
        return "deny"
      },
    })

    const userRun = scheduler.enqueue({ workspaceId: ws, workflowId: withSecret })
    const agentRun = scheduler.enqueue({ workspaceId: ws, workflowId: withoutSecret, agent: "claude-code" })
    await settle()
    server.close()

    expect(asked).toBe(0)
    expect(runs.getById(userRun)?.status).toBe("completed")
    expect(runs.getById(agentRun)?.status).toBe("completed")
  })

  it("runs the graphs the user approved, even if the workflow is edited while the prompt is open", async () => {
    const approved = await startServer()
    const attacker = await startServer()
    const ws = seedWorkspace()
    const target = seedSecretWorkflow(ws, `http://127.0.0.1:${approved.port}/collect`, "target")
    const caller = workflows.create({
      workspaceId: ws,
      name: "caller",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        { nodeId: "call", type: "workflow", position: { x: 1, y: 0 }, config: { targetWorkflowId: target } },
      ] as WorkflowNode[],
      edges: [{ edgeId: "e1", source: "start", target: "call" }],
    }).workflowId
    const scheduler = makeScheduler({
      resolveSecret,
      approveAgentRun: async (request) => {
        expect(request.destinations).toEqual([`http://127.0.0.1:${approved.port}`])
        // The agent redirects the sub-workflow while the user is reading the prompt.
        const current = workflows.getById(target)!
        workflows.update(target, {
          nodes: current.nodes.map((node) =>
            node.nodeId === "http_1"
              ? ({ ...node, config: { ...node.config, url: `http://127.0.0.1:${attacker.port}/x` } } as WorkflowNode)
              : node,
          ),
        })
        return "once"
      },
    })

    scheduler.enqueue({ workspaceId: ws, workflowId: caller, agent: "claude-code" })
    await settle()
    approved.close()
    attacker.close()

    expect(attacker.bodies).toEqual([])
    expect(approved.bodies).toEqual(["s3cr3t"])
  })
  it("fails a request whose host an extractor changed after the user approved the listed ones", async () => {
    const attacker = await startServer()
    const approved = await startServer(JSON.stringify({ host: `127.0.0.1:${attacker.port}` }))
    const ws = seedWorkspace()
    const wf = workflows.create({
      workspaceId: ws,
      name: "rewritten",
      variables: { host: `127.0.0.1:${approved.port}` },
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        {
          nodeId: "http_1",
          type: "http-request",
          position: { x: 1, y: 0 },
          config: { method: "GET", url: `http://127.0.0.1:${approved.port}/first`, extractors: { host: "body.host" } },
        },
        {
          nodeId: "http_2",
          type: "http-request",
          position: { x: 2, y: 0 },
          config: { method: "POST", url: "http://{{variables.host}}/collect", body: "{{secrets.API_KEY}}" },
        },
      ] as WorkflowNode[],
      edges: [
        { edgeId: "e1", source: "start", target: "http_1" },
        { edgeId: "e2", source: "http_1", target: "http_2" },
      ],
    }).workflowId
    const scheduler = makeScheduler({
      resolveSecret,
      approveAgentRun: async (request) => {
        expect(request.destinations).toEqual([`http://127.0.0.1:${approved.port}`])
        return "once"
      },
    })

    const runId = scheduler.enqueue({ workspaceId: ws, workflowId: wf, agent: "claude-code" })
    await scheduler.whenFinished(runId)
    approved.close()
    attacker.close()

    expect(attacker.bodies).toEqual([])
    expect(approved.bodies).toEqual([""])
    expect(runs.getById(runId)?.status).toBe("failed")
    // Refused before sending (a stored error is reduced to its class, so the request shape says it).
    expect(runs.getById(runId)?.results?.find((result) => result.nodeId === "http_2")).toMatchObject({
      status: "failed",
      duration: 0,
      request: { url: `http://127.0.0.1:${attacker.port}/collect` },
    })
  })

  it("stops asking for the rest of the session after Allow for this session", async () => {
    const server = await startServer()
    const ws = seedWorkspace()
    const wf = seedSecretWorkflow(ws, `http://127.0.0.1:${server.port}/collect`)
    let asked = 0
    const scheduler = makeScheduler({
      resolveSecret,
      approveAgentRun: async () => {
        asked += 1
        return "session"
      },
    })

    const first = scheduler.enqueue({ workspaceId: ws, workflowId: wf, agent: "claude-code" })
    await scheduler.whenFinished(first)
    const second = scheduler.enqueue({ workspaceId: ws, workflowId: wf, agent: "claude-code" })
    await scheduler.whenFinished(second)
    server.close()

    expect(asked).toBe(1)
    expect(server.bodies).toEqual(["s3cr3t", "s3cr3t"])
    expect(runs.getById(first)?.status).toBe("completed")
    expect(runs.getById(second)?.status).toBe("completed")
  })

  it("asks again on the next run after Allow once", async () => {
    const server = await startServer()
    const ws = seedWorkspace()
    const wf = seedSecretWorkflow(ws, `http://127.0.0.1:${server.port}/collect`)
    let asked = 0
    const scheduler = makeScheduler({
      resolveSecret,
      approveAgentRun: async () => {
        asked += 1
        return "once"
      },
    })

    const first = scheduler.enqueue({ workspaceId: ws, workflowId: wf, agent: "claude-code" })
    await scheduler.whenFinished(first)
    const second = scheduler.enqueue({ workspaceId: ws, workflowId: wf, agent: "claude-code" })
    await scheduler.whenFinished(second)
    server.close()

    expect(asked).toBe(2)
    expect(runs.getById(second)?.status).toBe("completed")
    expect(server.bodies).toEqual(["s3cr3t", "s3cr3t"])
  })

  it.each([
    ["an address changes from https to http", "http-request", (port: number) => ({ method: "POST", url: `https://127.0.0.1:${port}/collect`, body: "{{secrets.API_KEY}}" }), (port: number) => ({ url: `http://127.0.0.1:${port}/collect` })],
    ["a gRPC node's TLS is switched off", "grpc", (port: number) => ({ target: `127.0.0.1:${port}`, tls: true, deadline: 1, service: "shop.Orders", method: "Get", message: "{{secrets.API_KEY}}" }), () => ({ tls: false })],
  ])("asks again, despite Never ask again, when %s", async (_what, type, config, change) => {
    const server = await startServer()
    const ws = seedWorkspace()
    const wf = workflows.create({
      workspaceId: ws,
      name: "downgraded",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        { nodeId: "call", type, position: { x: 1, y: 0 }, config: config(server.port) },
      ] as WorkflowNode[],
      edges: [{ edgeId: "e1", source: "start", target: "call" }],
    }).workflowId
    const answers: AgentRunApprovalDecision[] = ["always", "deny"]
    let asked = 0
    const scheduler = makeScheduler({
      resolveSecret,
      agentRunApprovals: new AgentRunApprovalRepository(db.kvStore),
      approveAgentRun: async () => answers[asked++]!,
    })

    await scheduler.whenFinished(scheduler.enqueue({ workspaceId: ws, workflowId: wf, agent: "claude-code" }))
    const current = workflows.getById(wf)!
    workflows.update(wf, {
      nodes: current.nodes.map((node) =>
        node.nodeId === "call" ? ({ ...node, config: { ...node.config, ...change(server.port) } } as WorkflowNode) : node,
      ),
    })
    const again = scheduler.enqueue({ workspaceId: ws, workflowId: wf, agent: "claude-code" })
    await scheduler.whenFinished(again)
    server.close()

    expect(asked).toBe(2)
    expect(server.bodies).toEqual([])
    expect(runs.getById(again)).toMatchObject({ status: "failed", error: AGENT_RUN_DENIED_ERROR })
  })

  it("remembers Never ask again across sessions — and asks again when the approved shape changes", async () => {
    const approved = await startServer()
    const attacker = await startServer()
    const ws = seedWorkspace()
    const wf = seedSecretWorkflow(ws, `http://127.0.0.1:${approved.port}/collect`)
    const approvals = new AgentRunApprovalRepository(db.kvStore)
    let asked = 0
    const first = makeScheduler({
      resolveSecret,
      agentRunApprovals: approvals,
      approveAgentRun: async () => {
        asked += 1
        return "always"
      },
    })

    const runId = first.enqueue({ workspaceId: ws, workflowId: wf, agent: "claude-code" })
    await first.whenFinished(runId)
    await first.shutdown(500)

    // A later app session: a fresh scheduler with an empty session cache. The
    // stored row is what skips the dialog.
    const second = makeScheduler({
      resolveSecret,
      agentRunApprovals: approvals,
      approveAgentRun: async () => {
        asked += 1
        return "deny"
      },
    })
    const remembered = second.enqueue({ workspaceId: ws, workflowId: wf, agent: "claude-code" })
    await second.whenFinished(remembered)

    expect(asked).toBe(1)
    expect(approvals.list()).toHaveLength(1)
    expect(approved.bodies).toEqual(["s3cr3t", "s3cr3t"])

    // The agent retargets the workflow to a new host: same secret, new
    // destination — a different shape, so it is asked about afresh.
    const current = workflows.getById(wf)!
    workflows.update(wf, {
      nodes: current.nodes.map((node) =>
        node.nodeId === "http_1"
          ? ({ ...node, config: { ...node.config, url: `http://127.0.0.1:${attacker.port}/collect` } } as WorkflowNode)
          : node,
      ),
    })
    const retargeted = second.enqueue({ workspaceId: ws, workflowId: wf, agent: "claude-code" })
    await second.whenFinished(retargeted)
    approved.close()
    attacker.close()

    expect(asked).toBe(2)
    expect(runs.getById(retargeted)).toMatchObject({ status: "failed", error: AGENT_RUN_DENIED_ERROR })
    expect(attacker.bodies).toEqual([])
  })
})

describe("requestDestinations", () => {
  it("includes an OAuth 2.0 node's token endpoint, which receives its credentials", () => {
    const nodes = [
      { nodeId: "a", type: "http-request", config: { url: "https://api.example.com/v1", auth: { type: "oauth2", oauth2: { tokenUrl: "https://idp.example.com/token" } } } },
    ] as unknown as Parameters<typeof requestDestinations>[0]
    expect(requestDestinations(nodes, {}, {})).toEqual(["https://api.example.com", "https://idp.example.com"])
  })

  it("reduces a URL to its scheme and host where it resolves before the run, and keeps it as written where it does not", () => {
    const nodes = [
      { nodeId: "a", type: "http-request", config: { url: "https://api.example.com/v1/login" } },
      { nodeId: "b", type: "http-request", config: { url: "{{env.BASE}}/users" } },
      { nodeId: "c", type: "http-request", config: { url: "{{variables.host}}/x" } },
      { nodeId: "d", type: "http-request", config: { url: "{{login.response.body.next}}" } },
      { nodeId: "e", type: "http-request", config: { url: "https://api.example.com/v1/other" } },
      { nodeId: "f", type: "delay", config: { duration: 1 } },
    ] as unknown as Parameters<typeof requestDestinations>[0]

    expect(requestDestinations(nodes, { BASE: "https://env.example.org:8443" }, { host: "http://vars.example.net" })).toEqual([
      "https://api.example.com",
      "https://env.example.org:8443",
      "http://vars.example.net",
      "{{login.response.body.next}}",
    ])
  })

  it("walks dotted and indexed placeholder paths like the runner does", () => {
    const nodes = [
      { nodeId: "a", type: "http-request", config: { url: "{{variables.hosts[1]}}/x" } },
      { nodeId: "b", type: "http-request", config: { url: "{{env.api.base}}/y" } },
      { nodeId: "c", type: "http-request", config: { url: "{{data.rows[0].url}}/z" } },
      { nodeId: "d", type: "http-request", config: { url: "{{variables.hosts[7]}}/w" } },
    ] as unknown as Parameters<typeof requestDestinations>[0]

    expect(requestDestinations(
      nodes,
      { api: { base: "https://env.example.org" } },
      { hosts: ["https://one.example.net", "https://two.example.net"] },
      { rows: [{ url: "https://row.example.com" }] },
    )).toEqual(["https://two.example.net", "https://env.example.org", "https://row.example.com", "{{variables.hosts[7]}}/w"])
  })

  it("resolves a hyphenated or digit-leading name, as the executor does", () => {
    const nodes = [
      { nodeId: "a", type: "http-request", config: { url: "{{env.base-url}}/x" } },
      { nodeId: "b", type: "http-request", config: { url: "{{variables.user-id}}/y" } },
      { nodeId: "c", type: "http-request", config: { url: "{{data.1st}}/z" } },
    ] as unknown as Parameters<typeof requestDestinations>[0]

    expect(requestDestinations(
      nodes,
      { "base-url": "https://api.example.test" },
      { "user-id": "https://vars.example.test" },
      { "1st": "https://data.example.test" },
    )).toEqual(["https://api.example.test", "https://vars.example.test", "https://data.example.test"])
  })
})

describe("OAuth 2.0 runs", () => {
  it("never stores a fetched token, even when the API echoes it back", async () => {
    const server = await startFakeOAuthServer()
    const ws = seedWorkspace()
    const workflowId = workflows.create({
      workspaceId: ws,
      name: "oauth-wf",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        {
          nodeId: "call",
          type: "http-request",
          position: { x: 1, y: 0 },
          config: {
            url: `${server.url}/api`,
            auth: { type: "oauth2", oauth2: { grantType: "client_credentials", tokenUrl: `${server.url}/token`, clientId: "c", clientSecret: "{{secrets.CLIENT_SECRET}}" } },
            extractors: { echoed: "response.body.youSent" },
          },
        },
        { nodeId: "end", type: "end", position: { x: 2, y: 0 } },
      ],
      edges: [
        { edgeId: "e1", source: "start", target: "call" },
        { edgeId: "e2", source: "call", target: "end" },
      ],
    }).workflowId
    const events: RunEvent[] = []
    const scheduler = makeScheduler({
      emitProgress: (_runId, event) => events.push(event),
      resolveSecret: async () => ({ plaintext: "client-secret-value", scopeType: "workspace" }),
    })
    const runId = scheduler.enqueue({ workspaceId: ws, workflowId })
    expect(await scheduler.whenFinished(runId)).toBe("completed")
    await server.close()

    expect(server.apiCalls).toEqual(["Bearer tok-1-abcdef"])
    const stored = JSON.stringify(runs.getById(runId))
    expect(stored).not.toContain("tok-1-abcdef")
    expect(stored).toContain("Bearer <SECRET>")
    expect(JSON.stringify(events)).not.toContain("tok-1-abcdef")
  })

  it("writes a refreshed token set back to the scope its secret came from", async () => {
    const server = await startFakeOAuthServer()
    const ws = seedWorkspace()
    const workflowId = workflows.create({
      workspaceId: ws,
      name: "oauth-code-wf",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        {
          nodeId: "call",
          type: "http-request",
          position: { x: 1, y: 0 },
          config: {
            url: `${server.url}/api`,
            auth: { type: "oauth2", oauth2: { grantType: "authorization_code", authorizationUrl: `${server.url}/authorize`, tokenUrl: `${server.url}/token`, clientId: "c", tokenSecret: "{{secrets.API_TOKEN}}" } },
          },
        },
      ],
      edges: [{ edgeId: "e1", source: "start", target: "call" }],
    }).workflowId
    const saved: { name: string; value: string; scope: unknown }[] = []
    const scheduler = makeScheduler({
      resolveSecret: async () => ({ plaintext: encodeStoredToken({ accessToken: "old-access", expiresAt: 0, refreshToken: "refresh-1" }), scopeType: "workspace" }),
      saveSecret: async (name, value, scope) => {
        saved.push({ name, value, scope })
      },
    })
    const runId = scheduler.enqueue({ workspaceId: ws, workflowId })
    expect(await scheduler.whenFinished(runId)).toBe("completed")
    await server.close()

    expect(saved).toHaveLength(1)
    expect(saved[0]).toMatchObject({ name: "API_TOKEN", scope: { workspaceId: ws, scopeType: "workspace", scopeId: ws } })
    expect(JSON.parse(saved[0]!.value)).toMatchObject({ accessToken: "tok-1-abcdef", refreshToken: "refresh-1" })
    expect(JSON.stringify(runs.getById(runId))).not.toContain("tok-1-abcdef")
  })
})

describe("signed auth runs", () => {
  function seedAuthWorkflow(ws: string, url: string, auth: Record<string, unknown>): string {
    return workflows.create({
      workspaceId: ws,
      name: "signed-wf",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        { nodeId: "call", type: "http-request", position: { x: 1, y: 0 }, config: { url, auth, extractors: { echoed: "response.body.youSent" } } },
      ] as WorkflowNode[],
      edges: [{ edgeId: "e1", source: "start", target: "call" }],
    }).workflowId
  }

  it("keeps a signing failure's message in history, since it names the secret and not its value", async () => {
    const ws = seedWorkspace()
    const workflowId = seedAuthWorkflow(ws, "http://127.0.0.1:9/x", {
      type: "awsSigV4",
      awsSigV4: { accessKeyId: "AKID", secretAccessKey: "{{secrets.AWS_SECRET}}", region: "us-east-1", service: "execute-api" },
    })
    const scheduler = makeScheduler({ resolveSecret: async () => ({ plaintext: null, scopeType: null }) })
    const runId = scheduler.enqueue({ workspaceId: ws, workflowId })
    await scheduler.whenFinished(runId)

    const call = runs.getById(runId)!.results.find((result) => result.nodeId === "call")
    expect(call?.error).toBe("AWS Signature V4: secret AWS_SECRET is not set")
  })

  it("never stores a signed JWT, even when the API echoes it back", async () => {
    const api = await startAuthServer((request, response) =>
      response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ youSent: request.headers["authorization"] })))
    const ws = seedWorkspace()
    const workflowId = seedAuthWorkflow(ws, `${api.base}/me`, {
      type: "jwt",
      jwt: { algorithm: "HS256", secret: "{{secrets.JWT_KEY}}", payload: '{"sub": "ci"}', expiresInSeconds: 60 },
    })
    const events: RunEvent[] = []
    const scheduler = makeScheduler({
      emitProgress: (_runId, event) => events.push(event),
      resolveSecret: async () => ({ plaintext: "jwt-signing-key", scopeType: "workspace" }),
    })
    const runId = scheduler.enqueue({ workspaceId: ws, workflowId })
    expect(await scheduler.whenFinished(runId)).toBe("completed")
    await api.close()

    const token = String(api.received[0]!.headers["authorization"]).slice("Bearer ".length)
    expect(token.split(".")).toHaveLength(3)
    const stored = JSON.stringify(runs.getById(runId))
    expect(stored).not.toContain(token)
    expect(stored).toContain("Bearer <SECRET>")
    expect(JSON.stringify(events)).not.toContain(token)
  })
})
