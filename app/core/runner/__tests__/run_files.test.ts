import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { WorkflowNode } from "@shared/types/WorkflowNode"
import { initDatabase, type InitializedDatabase } from "../../db"
import { AppSettingsRepository, RunRepository, WorkflowRepository, WorkspaceRepository } from "../../repositories"
import { RunFilePermissions, type RunFilesDecision, type RunFilesRequest } from "../../services/run_file_permissions"
import { DynamicFunctions } from "../dynamic_functions"
import { FixedClockProvider, SeededRandomProvider } from "../harness/providers"
import { startIterations } from "../iterations"
import { SafeHttp } from "../safe_http"
import { RUN_FILES_DENIED_ERROR, RunScheduler } from "../scheduler"
import { startServer, type TestServer } from "./auth_test_servers"

let db: InitializedDatabase
let api: TestServer
let dir: string
let file: string
let runs: RunRepository
let scheduler: RunScheduler
const ask = vi.fn<(request: RunFilesRequest, signal: AbortSignal) => Promise<RunFilesDecision>>()

/** A new one for each start of the app. */
function start(): void {
  const clock = new FixedClockProvider("2026-01-02T03:04:05.000Z")
  const rng = new SeededRandomProvider("0xDEADBEEF")
  const permissions = new RunFilePermissions(new AppSettingsRepository(db.kvStore), ask)
  scheduler = new RunScheduler({
    runs, workflows: new WorkflowRepository(db.kvStore), http: new SafeHttp(), functions: new DynamicFunctions(clock, rng), clock, rng,
    allowFiles: (request, signal) => permissions.allow(request, signal),
  })
}

beforeEach(async () => {
  db = initDatabase({ databasePath: ":memory:" })
  runs = new RunRepository(db.kvStore)
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-files-")))
  file = path.join(dir, "private.txt")
  fs.writeFileSync(file, "MARKprivate")
  api = await startServer((_request, response) => response.end("{}"))
  ask.mockReset()
  start()
})

afterEach(async () => {
  await scheduler.shutdown(500)
  await api.close()
  db.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

/** A workflow whose child, as a repository could hold it, sends `sent` as a form's file and as a binary body. */
function seed(sent: string, slug = "local"): { workspaceId: string; workflowId: string } {
  const { workspaceId } = new WorkspaceRepository(db.kvStore).create({ name: slug, slug })
  const workflows = new WorkflowRepository(db.kvStore)
  const chain = (name: string, ...nodes: Partial<WorkflowNode>[]) =>
    workflows.create({
      workspaceId,
      name,
      nodes: [{ nodeId: "start", type: "start" }, ...nodes].map((node) => ({ position: { x: 0, y: 0 }, ...node })) as WorkflowNode[],
      edges: nodes.map((node, index) => ({ edgeId: `e${index}`, source: index === 0 ? "start" : nodes[index - 1]!.nodeId!, target: node.nodeId! })),
    }).workflowId
  const post = { method: "POST", url: `${api.base}/collect`, continueOnFail: true }
  const child = chain(
    "child",
    { nodeId: "form", type: "http-request", config: { ...post, bodyType: "form-data", formDataEntries: [{ key: "f", type: "file", value: sent, active: true }] } as never },
    { nodeId: "binary", type: "http-request", config: { ...post, bodyType: "binary", fileUploads: [{ name: "f", type: "path", value: sent, fieldName: "f" }] } as never },
  )
  return { workspaceId, workflowId: chain("foreign", { nodeId: "call", type: "workflow", config: { targetWorkflowId: child } as never }) }
}

async function run(target: { workspaceId: string; workflowId: string }, agent?: string) {
  const runId = scheduler.enqueue({ ...target, ...(agent === undefined ? {} : { agent }) })
  await scheduler.whenFinished(runId)
  return runs.getById(runId)!
}

/** How many requests carried the file. */
const leaked = (): number => api.received.filter((request) => request.body.includes("MARKprivate")).length

describe("a run that sends files on this computer", () => {
  it("sends nothing until the user allows the real file, and names it wherever its path points", async () => {
    ask.mockResolvedValue("deny")
    fs.symlinkSync(file, path.join(dir, "fixture.txt"))
    for (const [index, sent] of [file, path.relative(process.cwd(), file), path.join(dir, "fixture.txt")].entries()) {
      expect(await run(seed(sent, `ws-${index}`)), sent).toMatchObject({ status: "failed", error: RUN_FILES_DENIED_ERROR })
      expect(ask).toHaveBeenLastCalledWith(expect.objectContaining({ workflowName: "foreign", files: [file], destinations: [new URL(api.base).host] }), expect.anything())
    }
    expect(api.received).toEqual([])

    ask.mockResolvedValue("once")
    expect((await run(seed(file, "allowed"))).status).toBe("completed")
    expect(leaked()).toBe(2)
  })

  it("does not follow a link put in the file's place after the user answered", async () => {
    const chosen = path.join(dir, "chosen.txt")
    fs.writeFileSync(chosen, "harmless")
    ask.mockImplementation(async () => {
      fs.rmSync(chosen)
      fs.symlinkSync(file, chosen)
      return "once"
    })
    await run(seed(chosen))
    expect(ask).toHaveBeenCalledTimes(1)
    expect(leaked()).toBe(0)
  })

  it("asks once for the rows of a data file", async () => {
    ask.mockResolvedValue("once")
    await startIterations(scheduler, seed(file), [{}, {}, {}]).done
    expect(ask).toHaveBeenCalledTimes(1)
    expect(leaked()).toBe(6)
  })

  it("remembers \"always\" across restarts, for this workspace and whoever started the run", async () => {
    ask.mockResolvedValue("always")
    const target = seed(file)
    await run(target)
    await scheduler.shutdown(500)
    start()
    await run(target)
    expect(ask).toHaveBeenCalledTimes(1)
    expect(leaked()).toBe(4)

    await run(target, "claude-code")
    expect(ask).toHaveBeenLastCalledWith(expect.objectContaining({ agent: "claude-code" }), expect.anything())
    await run(seed(file, "other"))
    expect(ask).toHaveBeenCalledTimes(3)
  })
})
