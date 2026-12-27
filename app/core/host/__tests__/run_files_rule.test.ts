import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { WorkflowNode } from "@shared/types/WorkflowNode"
import { initDatabase, type InitializedDatabase } from "../../db"
import { RunRepository, WorkflowRepository, WorkspaceRepository } from "../../repositories"
import { DynamicFunctions } from "../../runner/dynamic_functions"
import { FixedClockProvider, SeededRandomProvider } from "../../runner/harness/providers"
import { SafeHttp } from "../../runner/safe_http"
import { RUN_FILES_DENIED_ERROR, RunScheduler } from "../../runner/scheduler"
import { startServer, type TestServer } from "../../runner/__tests__/auth_test_servers"
import { hostRunFiles, type HostRunFiles } from "../run_files_rule"

let db: InitializedDatabase
let api: TestServer
let dir: string
let repository: string
let outside: string
let runs: RunRepository
let workflows: WorkflowRepository
let workspaceId: string
let stood: string
const ask = vi.fn<HostRunFiles["ask"]>()
const folder = vi.fn<HostRunFiles["folder"]>()

beforeEach(async () => {
  db = initDatabase({ databasePath: ":memory:" })
  runs = new RunRepository(db.kvStore)
  workflows = new WorkflowRepository(db.kvStore)
  workspaceId = new WorkspaceRepository(db.kvStore).create({ name: "w", slug: "w" }).workspaceId
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-rule-")))
  repository = path.join(dir, "repository")
  fs.mkdirSync(path.join(repository, ".git"), { recursive: true })
  fs.writeFileSync(path.join(repository, ".git", "HEAD"), "ref: refs/heads/main\n")
  fs.writeFileSync(path.join(repository, "fixture.txt"), "MARKfixture")
  outside = path.join(dir, "private.txt")
  fs.writeFileSync(outside, "MARKprivate")
  api = await startServer((_request, response) => response.end("{}"))
  stood = process.cwd()
  ask.mockReset().mockResolvedValue(false)
  folder.mockReset().mockReturnValue(repository)
})

afterEach(async () => {
  process.chdir(stood)
  await api.close()
  db.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

function scheduler(runFiles: HostRunFiles | undefined = { folder, ask }, stop?: AbortSignal): RunScheduler {
  const clock = new FixedClockProvider("2026-01-02T03:04:05.000Z")
  const rng = new SeededRandomProvider("0xDEADBEEF")
  return new RunScheduler({
    runs, workflows, http: new SafeHttp(), functions: new DynamicFunctions(clock, rng), clock, rng,
    allowFiles: hostRunFiles(runFiles), ...(stop === undefined ? {} : { stop }),
  })
}

/** A workflow whose only step sends these files as a form. */
function sends(files: readonly string[], step: object = {}): { workspaceId: string; workflowId: string } {
  const workflowId = workflows.create({
    workspaceId,
    name: "sends",
    nodes: [
      { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
      {
        nodeId: "form", type: "http-request", position: { x: 0, y: 0 },
        config: { method: "POST", url: `${api.base}/collect`, bodyType: "form-data", formDataEntries: files.map((value, index) => ({ key: `f${index}`, type: "file", value, active: true })), ...step },
      },
    ] as WorkflowNode[],
    edges: [{ edgeId: "e", source: "start", target: "form" }],
  }).workflowId
  return { workspaceId, workflowId }
}

async function run(target: { workspaceId: string; workflowId: string }, on = scheduler()) {
  const runId = on.enqueue(target)
  await on.whenFinished(runId)
  return runs.getById(runId)!
}

const sent = (): string => api.received.map((request) => request.body).join("")

describe("the files a run of a host may send", () => {
  it("reads what is in the repository folder without a question, and asks for the rest with the workflow", async () => {
    ask.mockResolvedValue(true)
    const target = sends([path.join(repository, "fixture.txt"), outside])
    expect((await run(target)).status).toBe("completed")
    expect(ask.mock.calls.map(([question]) => question)).toEqual([
      expect.objectContaining({
        files: [outside],
        destinations: [api.base],
        workspaceId,
        workflowId: target.workflowId,
        workflowName: "sends",
        nodes: expect.arrayContaining([expect.objectContaining({ nodeId: "form" })]),
      }),
    ])
    expect(folder).toHaveBeenCalledWith(workspaceId)
    expect(sent()).toContain("MARKfixture")
    expect(sent()).toContain("MARKprivate")
  })

  it("asks with the real path for a link in the folder that leads out, and for what git keeps in .git", async () => {
    fs.symlinkSync(outside, path.join(repository, "link.txt"))
    for (const [file, real] of [
      [path.join(repository, "link.txt"), outside],
      [path.join(repository, ".git", "HEAD"), path.join(repository, ".git", "HEAD")],
    ] as const) {
      expect(await run(sends([file])), file).toMatchObject({ status: "failed", error: RUN_FILES_DENIED_ERROR })
      expect(ask).toHaveBeenLastCalledWith(expect.objectContaining({ files: [real] }), expect.anything())
    }
    expect(api.received).toEqual([])
  })

  it("follows a file that appears during the run before it judges or names it", async () => {
    const rule = hostRunFiles({ folder, ask })
    const link = path.join(repository, "later.txt")
    fs.symlinkSync(outside, link)
    await rule({ files: [link], destinations: ["https://a.test"], workspaceId } as never, new AbortController().signal)
    expect(ask).toHaveBeenLastCalledWith(expect.objectContaining({ files: [outside] }), expect.anything())
  })

  it("takes a relative path from where the process stands, not from the repository folder", async () => {
    const elsewhere = path.join(dir, "elsewhere")
    fs.mkdirSync(elsewhere)
    fs.writeFileSync(path.join(elsewhere, "fixture.txt"), "MARKelsewhere")
    process.chdir(elsewhere)
    ask.mockResolvedValue(true)
    expect((await run(sends(["fixture.txt"]))).status).toBe("completed")
    expect(ask).toHaveBeenLastCalledWith(expect.objectContaining({ files: [path.join(elsewhere, "fixture.txt")] }), expect.anything())
    expect(sent()).toContain("MARKelsewhere")
    expect(sent()).not.toContain("MARKfixture")
  })

  it("asks about every file when the host names no folder, or one that is not there", async () => {
    const inside = path.join(repository, "fixture.txt")
    for (const named of [undefined, path.join(dir, "gone")]) {
      folder.mockReturnValue(named)
      expect((await run(sends([inside]))).error).toBe(RUN_FILES_DENIED_ERROR)
      expect(ask).toHaveBeenLastCalledWith(expect.objectContaining({ files: [inside] }), expect.anything())
    }
  })

  it("refuses every file of a host that answers no questions about files", async () => {
    const host = hostRunFiles(undefined)
    expect((await run(sends([path.join(repository, "fixture.txt")]), scheduler(undefined))).status).toBe("completed")
    expect(await host({ files: [outside] } as never, new AbortController().signal)).toBe(false)
  })

  it("takes a question that fails for a no", async () => {
    ask.mockImplementation(() => {
      throw new Error("the host is gone")
    })
    expect(await run(sends([outside]))).toMatchObject({ status: "failed", error: RUN_FILES_DENIED_ERROR })
    expect(api.received).toEqual([])
  })

  it("ends a cancelled or stopped run whose question is never answered", async () => {
    for (const how of ["cancel", "stop"] as const) {
      const signals: AbortSignal[] = []
      ask.mockImplementation((_question, signal) => new Promise(() => void signals.push(signal)))
      const stopping = new AbortController()
      const on = scheduler({ folder, ask }, stopping.signal)
      const runId = on.enqueue(sends([outside]))
      await vi.waitFor(() => expect(signals).toHaveLength(1))
      if (how === "cancel") on.cancel(runId)
      else stopping.abort()
      expect(await on.whenFinished(runId), how).toBe("cancelled")
      expect(signals[0]!.aborted).toBe(true)
    }
  })

  it("does not send another allowed file for a path that came to lead to it", async () => {
    const second = path.join(dir, "second.txt")
    const link = path.join(dir, "link.txt")
    fs.writeFileSync(second, "MARKsecond")
    fs.symlinkSync(outside, link)
    // Both files are allowed; the path comes to lead to the other one while the host thinks.
    ask.mockImplementationOnce(async () => {
      fs.rmSync(link)
      fs.symlinkSync(second, link)
      return true
    })
    expect((await run(sends([link, second]))).status).toBe("failed")
    expect(api.received).toEqual([])
  })
})
