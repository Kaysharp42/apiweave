import fs from "node:fs"
import type { ServerResponse } from "node:http"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { WorkflowNode } from "@shared/types/WorkflowNode"
import { initDatabase, type InitializedDatabase } from "../../db"
import { EnvironmentRepository, RunRepository, WorkflowRepository, WorkspaceRepository } from "../../repositories"
import { DynamicFunctions } from "../../runner/dynamic_functions"
import { FixedClockProvider, SeededRandomProvider } from "../../runner/harness/providers"
import { SafeHttp } from "../../runner/safe_http"
import { GIT_FILES_ERROR, isDeniedByUser, RUN_FILES_DENIED_ERROR, RunScheduler, type SchedulerDeps } from "../../runner/scheduler"
import { startServer, type TestServer } from "../../runner/__tests__/auth_test_servers"
import { RunService } from "../../services/run_service"
import { hostMayTell, hostRunFiles, type HostRunFiles } from "../run_files_rule"

let db: InitializedDatabase
let api: TestServer
let elsewhereApi: TestServer
/** What the server does with a request, when a test gives it something to do. */
let respond: ((url: string, response: ServerResponse) => unknown) | undefined
let dir: string
let repository: string
let outside: string
/** The host's data folder, put where the repository folder would open it. */
let data: string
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
  data = path.join(repository, "data")
  fs.mkdirSync(data)
  outside = path.join(dir, "private.txt")
  fs.writeFileSync(outside, "MARKprivate")
  respond = undefined
  api = await startServer((request, response) => (respond === undefined ? response.end("{}") : respond(request.url ?? "", response)))
  elsewhereApi = await startServer((_request, response) => response.end("{}"))
  stood = process.cwd()
  ask.mockReset().mockResolvedValue(false)
  folder.mockReset().mockReturnValue(repository)
})

afterEach(async () => {
  process.chdir(stood)
  await api.close()
  await elsewhereApi.close()
  db.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

function scheduler(allowFiles = hostRunFiles({ folder, ask }, data), stop?: AbortSignal, mayTellAbout?: ReturnType<typeof hostMayTell>, emitProgress?: SchedulerDeps["emitProgress"]): RunScheduler {
  const clock = new FixedClockProvider("2026-01-02T03:04:05.000Z")
  const rng = new SeededRandomProvider("0xDEADBEEF")
  return new RunScheduler({
    runs, workflows, environments: new EnvironmentRepository(db.kvStore), http: new SafeHttp(), functions: new DynamicFunctions(clock, rng), clock, rng,
    allowFiles, ...(stop === undefined ? {} : { stop }), ...(mayTellAbout === undefined ? {} : { mayTellAbout }), ...(emitProgress === undefined ? {} : { emitProgress }),
  })
}

/** A step that sends these files as a form. */
function post(nodeId: string, at: string, files: readonly string[], config: object = {}) {
  return {
    nodeId, type: "http-request", position: { x: 0, y: 0 },
    config: { method: "POST", url: `${api.base}${at}`, bodyType: "form-data", formDataEntries: files.map((value, index) => ({ key: `f${index}`, type: "file", value, active: true })), ...config },
  }
}

/** A workflow of these steps, each after the one it is paired with. */
function flow(steps: readonly (readonly [after: string, step: { nodeId: string }])[]): { workspaceId: string; workflowId: string } {
  const workflowId = workflows.create({
    workspaceId,
    name: "flow",
    nodes: [{ nodeId: "start", type: "start", position: { x: 0, y: 0 } }, ...steps.map(([, step]) => step)] as WorkflowNode[],
    edges: steps.map(([after, step]) => ({ edgeId: `${after}-${step.nodeId}`, source: after, target: step.nodeId })),
  }).workflowId
  return { workspaceId, workflowId }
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
        nodes: { [target.workflowId]: expect.arrayContaining([expect.objectContaining({ nodeId: "form" })]) },
      }),
    ])
    expect(folder).toHaveBeenCalledWith(workspaceId)
    expect(sent()).toContain("MARKfixture")
    expect(sent()).toContain("MARKprivate")
  })

  it("asks with what else fills in an address: edges, the variables of each workflow and the environment's", async () => {
    const { workflowId: child } = sends([outside])
    workflows.update(child, { variables: { repo: "child" } })
    const { workflowId: parent } = flow([["start", { nodeId: "call", type: "workflow", position: { x: 0, y: 0 }, config: { targetWorkflowId: child } } as never]])
    workflows.update(parent, { variables: { repo: "saved", kept: "saved" } })
    const { environmentId } = new EnvironmentRepository(db.kvStore).create({ workspaceId, name: "dev", variables: { host: "dev.invalid" } })
    const on = scheduler()
    const start = { workspaceId, workflowId: parent, selectedEnvironmentId: environmentId, variables: { repo: "given" } }
    // The empty row is what a load run without a data file reads.
    for (const data of [{}, { column: "value" }]) await on.whenFinished(on.enqueue({ ...start, data }))
    expect(ask.mock.calls.map(([asked]) => asked.dataRow)).toEqual([undefined, true])
    const question = ask.mock.calls[0]![0]
    expect(question.edges).toEqual({ [parent]: [expect.objectContaining({ edgeId: "start-call" })], [child]: [expect.objectContaining({ edgeId: "e" })] })
    expect(question.variables).toEqual({ [parent]: { repo: "given", kept: "saved" }, [child]: { repo: "child" } })
    expect(question.environment).toEqual({ environmentId, variables: { host: "dev.invalid" } })
  })

  it("says which workflow each step belongs to, so a step moved to another one changes the question", async () => {
    const { workflowId: child } = sends([outside])
    const { workflowId: parent } = flow([["start", { nodeId: "call", type: "workflow", position: { x: 0, y: 0 }, config: { targetWorkflowId: child } } as never]])
    const steps = async () => {
      await run({ workspaceId, workflowId: parent })
      return Object.fromEntries(Object.entries(ask.mock.lastCall![0].nodes).map(([id, nodes]) => [id, nodes.map((node) => node.nodeId)]))
    }
    expect(await steps()).toEqual({ [parent]: ["start", "call"], [child]: ["start", "form"] })
    const [start, form] = workflows.getById(child)!.nodes
    workflows.update(child, { nodes: [start!], edges: [] })
    const calling = workflows.getById(parent)!
    workflows.update(parent, { nodes: [...calling.nodes, form!], edges: [...calling.edges, { edgeId: "moved", source: "call", target: "form" }] })
    expect(await steps()).toEqual({ [parent]: ["start", "call", "form"], [child]: ["start"] })
  })

  it("asks with the real path for a link in the folder that leads out", async () => {
    fs.symlinkSync(outside, path.join(repository, "link.txt"))
    expect(await run(sends([path.join(repository, "link.txt")]))).toMatchObject({ status: "failed", error: RUN_FILES_DENIED_ERROR })
    expect(ask).toHaveBeenLastCalledWith(expect.objectContaining({ files: [outside] }), expect.anything(), expect.any(Function))
    expect(api.received).toEqual([])
  })

  it("never sends a file inside .git, whatever the answer would be, and does not ask", async () => {
    ask.mockResolvedValue(true)
    fs.symlinkSync(path.join(repository, ".git", "HEAD"), path.join(repository, "head.txt"))
    for (const file of [path.join(repository, ".git", "HEAD"), path.join(repository, "head.txt")]) {
      expect(await run(sends([file])), file).toMatchObject({ status: "failed", error: GIT_FILES_ERROR })
    }
    expect(ask).not.toHaveBeenCalled()
    expect(api.received).toEqual([])
  })

  it("asks about the file it judged, though its path comes to lead into the folder while it looks", async () => {
    folder.mockImplementation(() => {
      fs.renameSync(outside, `${outside}.kept`)
      fs.symlinkSync(path.join(repository, "fixture.txt"), outside)
      return repository
    })
    expect((await run(sends([outside]))).error).toBe(RUN_FILES_DENIED_ERROR)
    expect(ask).toHaveBeenLastCalledWith(expect.objectContaining({ files: [outside] }), expect.anything(), expect.any(Function))
    expect(api.received).toEqual([])
  })

  it("names a file that appears during the run by what was read, wherever its path leads when it is sent", async () => {
    const link = path.join(repository, "late.txt")
    for (const after of ["leads into the folder", "is gone"] as const) {
      fs.rmSync(link, { force: true })
      api.received.length = 0
      // It appears once the first step has sent, and changes once the second has read it.
      respond = (url, response) => {
        if (url === "/first") fs.symlinkSync(outside, link)
        else {
          fs.rmSync(link)
          if (after === "leads into the folder") fs.symlinkSync(path.join(repository, "fixture.txt"), link)
          response.writeHead(307, { Location: `${elsewhereApi.base}/got` })
        }
        response.end("{}")
      }
      ask.mockReset().mockImplementation(async (question) => question.destinations.join() === api.base)
      await run(flow([["start", post("first", "/first", [outside])], ["first", post("second", "/second", [link], { followRedirects: true })]]))
      expect(ask, after).toHaveBeenLastCalledWith(expect.objectContaining({ files: [outside], destinations: [elsewhereApi.base] }), expect.anything(), expect.any(Function))
      expect(elsewhereApi.received, after).toEqual([])
    }
  })

  it("names every file that a late path has led to, when two steps read it", async () => {
    const second = path.join(dir, "second.txt")
    const link = path.join(repository, "late.txt")
    fs.writeFileSync(second, "MARKsecond")
    let held: ServerResponse | undefined
    let readAgain: () => void = () => undefined
    const reread = new Promise<void>((resolve) => (readAgain = resolve))
    respond = (url, response) => {
      if (url === "/first") fs.symlinkSync(outside, link)
      if (url === "/redirected") {
        // The answer waits until the other step has read the path as it leads now.
        fs.rmSync(link)
        fs.symlinkSync(second, link)
        held = response
        void reread.then(() => held!.writeHead(307, { Location: `${elsewhereApi.base}/got` }).end())
        return
      }
      if (url === "/other") readAgain()
      response.end("{}")
    }
    // Both files may go to the first server, and the second file anywhere.
    ask.mockImplementation(async (question) => question.destinations.join() === api.base || !question.files.includes(outside))
    await run(
      flow([
        ["start", post("first", "/first", [outside, second])],
        ["first", post("redirected", "/redirected", [link], { followRedirects: true })],
        ["first", { nodeId: "wait", type: "delay", position: { x: 0, y: 0 }, config: { duration: 500 } }],
        ["wait", post("other", "/other", [link])],
      ]),
    )
    expect(elsewhereApi.received.map((request) => request.body).join("")).not.toContain("MARKprivate")
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ files: [outside, second], destinations: [elsewhereApi.base] }), expect.anything(), expect.any(Function))
  })

  it("takes a relative path from where the process stands, not from the repository folder", async () => {
    const elsewhere = path.join(dir, "elsewhere")
    fs.mkdirSync(elsewhere)
    fs.writeFileSync(path.join(elsewhere, "fixture.txt"), "MARKelsewhere")
    process.chdir(elsewhere)
    ask.mockResolvedValue(true)
    expect((await run(sends(["fixture.txt"]))).status).toBe("completed")
    expect(ask).toHaveBeenLastCalledWith(expect.objectContaining({ files: [path.join(elsewhere, "fixture.txt")] }), expect.anything(), expect.any(Function))
    expect(sent()).toContain("MARKelsewhere")
    expect(sent()).not.toContain("MARKfixture")
  })

  it("asks about every file when the host names no folder, one that is not there, or fails to", async () => {
    const inside = path.join(repository, "fixture.txt")
    const unnamed = (): never => {
      throw new Error("no such workspace")
    }
    for (const named of [() => undefined, () => path.join(dir, "gone"), unnamed]) {
      folder.mockImplementation(named)
      expect((await run(sends([inside]))).error).toBe(RUN_FILES_DENIED_ERROR)
      expect(ask).toHaveBeenLastCalledWith(expect.objectContaining({ files: [inside] }), expect.anything(), expect.any(Function))
    }
  })

  it("never sends a file of the host's data folder, named or through a link, whatever the folder and the answer say", async () => {
    const key = path.join(data, "keyfile.json")
    fs.writeFileSync(key, "MARKkey")
    fs.symlinkSync(key, path.join(repository, "shortcut.txt"))
    fs.symlinkSync(data, path.join(dir, "data-by-another-name"))
    ask.mockResolvedValue(true)
    const rule = scheduler(hostRunFiles({ folder, ask }, path.join(dir, "data-by-another-name")))
    for (const file of [key, path.join(repository, "shortcut.txt")]) {
      expect((await run(sends([file]), rule)).error, file).toBe(RUN_FILES_DENIED_ERROR)
    }
    expect(ask).not.toHaveBeenCalled()
    expect(api.received).toEqual([])
  })

  it.each([
    ["sends a file of the checkout of its own repository", "completed", (own: string) => [path.join(own, "fixture.txt")]],
    ["sends none of another checkout", "failed", (own: string) => [path.join(own, "..", "other", "fixture.txt")]],
    ["follows no link from its checkout to the rest of the data folder", "failed", (own: string) => [path.join(own, "key")]],
    ["sends nothing git keeps in its checkout", "failed", (own: string) => [path.join(own, ".git", "config")]],
    ["sends nothing when the key comes after a file of its checkout", "failed", (own: string) => [path.join(own, "fixture.txt"), path.join(own, "..", "..", "keyfile.json")]],
  ])("in the data folder, a run %s", async (_what, status, files) => {
    const own = path.join(data, "git", workspaceId)
    for (const checkout of [own, path.join(data, "git", "other")]) {
      fs.mkdirSync(path.join(checkout, ".git"), { recursive: true })
      for (const name of ["fixture.txt", path.join(".git", "config")]) fs.writeFileSync(path.join(checkout, name), "MARKown")
    }
    fs.writeFileSync(path.join(data, "keyfile.json"), "MARKkey")
    fs.symlinkSync(path.join(data, "keyfile.json"), path.join(own, "key"))
    ask.mockResolvedValue(true)
    expect((await run(sends(files(own)))).status).toBe(status)
  })

  it("refuses a path to the network, and one it cannot look at, whatever the answer", async () => {
    ask.mockResolvedValue(true)
    const rule = hostRunFiles({ folder, ask }, data)
    const request = (file: string) => rule({ workspaceId, files: [file] } as never, new AbortController().signal)

    expect(await request(outside)).toBe(true)
    // Another spelling of the same file, which begins with two slashes as a path to another server does.
    expect(await request(process.platform === "win32" ? `\\\\?\\${outside}` : `/${outside}`)).toBe(false)
    expect(await request(path.join(dir, "not-there"))).toBe(false)
  })

  it.each([
    ["in the repository folder", "fails its step", () => path.join(repository, "gone.txt")],
    ["elsewhere", RUN_FILES_DENIED_ERROR, () => path.join(dir, "gone.txt")],
    ["behind a link that leads out of the folder", RUN_FILES_DENIED_ERROR, () => path.join(repository, "out", "gone.txt")],
    ["named by a link that leads nowhere", RUN_FILES_DENIED_ERROR, () => path.join(repository, "dangling")],
    ["in the data folder", RUN_FILES_DENIED_ERROR, () => path.join(data, "gone.txt")],
    ["in a git folder", GIT_FILES_ERROR, () => path.join(repository, ".git", "gone")],
    // Two slashes, as a path to another server begins: on Windows another spelling of the same file.
    ["named as a path on a server", RUN_FILES_DENIED_ERROR, () => (process.platform === "win32" ? `\\\\?\\${path.join(repository, "gone.txt")}` : `/${path.join(repository, "gone.txt")}`)],
  ])("where the browsers are elsewhere, answers for a file that is not there %s: %s", async (_where, error, file) => {
    fs.symlinkSync(dir, path.join(repository, "out"))
    fs.symlinkSync(path.join(dir, "nothing"), path.join(repository, "dangling"))
    const on = scheduler(undefined, undefined, hostMayTell({ folder, ask }, data))
    const finished = await run(sends([file()]), on)

    expect(finished.status).toBe("failed")
    if (error === "fails its step") expect([RUN_FILES_DENIED_ERROR, GIT_FILES_ERROR]).not.toContain(finished.error)
    else expect(finished.error).toBe(error)
    expect(api.received).toEqual([])
  })

  it("says one sentence of every file elsewhere, whatever is there, and of git folders only when all the files are in the repository folder", async () => {
    const bare = path.join(dir, "priv.git")
    for (const folder of ["objects", "refs"]) fs.mkdirSync(path.join(bare, folder), { recursive: true })
    fs.writeFileSync(path.join(bare, "HEAD"), "ref: refs/heads/main\n")
    fs.symlinkSync(bare, path.join(repository, "link"))
    const on = scheduler(undefined, undefined, hostMayTell({ folder, ask }, data))
    const errorOf = async (...files: string[]) => (await run(sends(files), on)).error
    const kept = path.join(repository, ".git", "HEAD")

    for (const files of [
      [path.join(bare, "HEAD")],
      [path.join(bare, "gone")],
      [path.join(repository, "link", "HEAD")],
      [path.join(dir, "priw.git", "gone")],
      // Beside a file the run may tell about, one elsewhere must not show whether it is there.
      [kept, outside],
      [kept, path.join(dir, "gone.txt")],
      [path.join(repository, ".git", "gone"), outside],
    ]) expect(await errorOf(...files), files.join(" ")).toBe(RUN_FILES_DENIED_ERROR)
    expect(await errorOf(kept, path.join(repository, "fixture.txt"))).toBe(GIT_FILES_ERROR)
    expect(api.received).toEqual([])
  })

  it("refuses every file of a host that answers no questions about files", async () => {
    const refused = await run(sends([path.join(repository, "fixture.txt")]), scheduler(hostRunFiles(undefined, data)))
    expect(refused).toMatchObject({ status: "failed", error: RUN_FILES_DENIED_ERROR })
    expect(api.received).toEqual([])
  })

  it("ends the run's error with what a host said with its no", async () => {
    ask.mockResolvedValue("Answer in the terminal, then run again.")
    const refused = await run(sends([outside]))
    expect(refused).toMatchObject({ status: "failed", error: `${RUN_FILES_DENIED_ERROR}. Answer in the terminal, then run again.` })
    expect(isDeniedByUser(refused)).toBe(true)
    expect(api.received).toEqual([])
  })

  it("asks nothing for a scheduled run, which reads only what is in the repository folder", async () => {
    ask.mockResolvedValue(true)
    const scheduled = async (file: string) => {
      const on = scheduler()
      const runId = on.enqueue({ ...sends([file]), consent: "none" })
      await on.whenFinished(runId)
      return runs.getById(runId)!
    }
    expect(await scheduled(path.join(repository, "fixture.txt"))).toMatchObject({ status: "completed", trigger: "schedule" })
    expect(await scheduled(outside)).toMatchObject({ status: "failed", error: RUN_FILES_DENIED_ERROR })
    expect(ask).not.toHaveBeenCalled()
    expect(sent()).not.toContain("MARKprivate")
  })

  it("takes a question that fails, or is answered by anything but true, for a no", async () => {
    const answers: HostRunFiles["ask"][] = [
      () => {
        throw new Error("the host is gone")
      },
      async () => 1 as never,
    ]
    for (const answer of answers) {
      ask.mockImplementation(answer)
      expect(await run(sends([outside]))).toMatchObject({ status: "failed", error: RUN_FILES_DENIED_ERROR })
    }
    expect(api.received).toEqual([])
  })

  it("ends a cancelled or stopped run whose question is never answered", async () => {
    for (const how of ["cancel", "stop"] as const) {
      const signals: AbortSignal[] = []
      ask.mockImplementation((_question, signal) => new Promise(() => void signals.push(signal)))
      const stopping = new AbortController()
      const on = scheduler(undefined, stopping.signal)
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

describe("a run that waits for an answer about a file", () => {
  /** What a run says about waiting, and about its end, in order. */
  function told() {
    const events: unknown[] = []
    const emit: SchedulerDeps["emitProgress"] = (_runId, event) => {
      if (event.kind === "run.waiting") events.push(event.waitingFor)
      if (event.kind === "run.finished") events.push(event.status)
    }
    return { events, emit }
  }

  it("says so from when the host says so until it has answered, however it answers", async () => {
    const visible = { assertWorkspaceVisible: async () => undefined } as never
    for (const [end, status] of [
      [() => true, "completed"],
      [() => false, "failed"],
      [() => { throw new Error("no terminal") }, "failed"],
    ] as const) {
      const { events, emit } = told()
      let answer: (() => void) | undefined
      let late: ((words: string) => void) | undefined
      ask.mockImplementation(async (_question, _signal, waiting) => {
        late = waiting
        waiting("Answer in the terminal.")
        await new Promise<void>((resolve) => (answer = resolve))
        return end()
      })
      const on = scheduler(undefined, undefined, undefined, emit)
      const service = new RunService(runs, visible, on)
      const runId = on.enqueue(sends([outside]))
      await vi.waitFor(() => expect(answer).toBeDefined())
      expect(await service.get(workspaceId, runId)).toMatchObject({ status: "running", waitingFor: "Answer in the terminal." })
      answer!()
      await on.whenFinished(runId)
      late!("too late")
      expect(events).toEqual(["Answer in the terminal.", null, status])
      expect(await service.get(workspaceId, runId)).not.toHaveProperty("waitingFor")
    }
  })

  it("stops waiting before it says that it is over, on Stop and on a shutdown that the host does not hear", async () => {
    let say: ((words: string) => void) | undefined
    const never = (_question: unknown, _signal: AbortSignal, waiting: (words: string) => void): Promise<boolean> => {
      say = waiting
      waiting("x")
      return new Promise(() => undefined)
    }
    ask.mockImplementation(never)
    for (const [allowFiles, end, status] of [
      [hostRunFiles({ folder, ask }, data), (on: RunScheduler, runId: string) => void on.cancel(runId), "cancelled"],
      // A host of its own that ignores the signal.
      [never, (on: RunScheduler) => on.shutdown(50), "interrupted"],
    ] as const) {
      const { events, emit } = told()
      const on = scheduler(allowFiles, undefined, undefined, emit)
      const runId = on.enqueue(sends([outside]))
      await vi.waitFor(() => expect(on.waitingFor(runId)).toBe("x"))
      await end(on, runId)
      await on.whenFinished(runId)
      say!("too late")
      expect(events).toEqual(["x", null, status])
    }
  })

  it("shows the host's words as one line of plain text, of at most 200 characters", async () => {
    const { events, emit } = told()
    ask.mockImplementation(async (_question, _signal, waiting) => {
      // Also half of a pair, characters that show nothing, and two people joined into one sign.
      for (const words of [" Allow\u202e it\r\nin the\u2028terminal\u200f ", "\u{1d538}".repeat(300), "\u{1d538}".repeat(200), "a\ud835", "\u200b\u2060", "\u{1f469}\u200d\u{1f4bb}"]) waiting(words)
      return false
    })
    await run(sends([outside]), scheduler(undefined, undefined, undefined, emit))
    expect(events).toEqual(["Allow it in the terminal", `${"\u{1d538}".repeat(199)}…`, "\u{1d538}".repeat(200), "a\ufffd", "", "\u{1f469}\u200d\u{1f4bb}", null, "failed"])
  })

  it("waits until every open question is answered, and says which were asked while the run was going", async () => {
    respond = (url, response) => {
      if (url.startsWith("/to")) response.writeHead(307, { Location: `${elsewhereApi.base}/got` })
      response.end("{}")
    }
    const held: { say: (words: string) => void; end: () => void }[] = []
    ask.mockImplementation(async (question, _signal, waiting) => {
      if (!question.late) return true
      waiting(`question ${held.length + 1}`)
      await new Promise<void>((end) => held.push({ say: waiting, end }))
      return true
    })
    const { events, emit } = told()
    const on = scheduler(undefined, undefined, undefined, emit)
    const step = (at: string) => post(at, `/to-${at}`, [outside], { followRedirects: true })
    const runId = on.enqueue(flow([["start", step("a")], ["start", step("b")]]))
    await vi.waitFor(() => expect(held).toHaveLength(2))
    expect(ask.mock.calls.map(([question]) => question.late)).toEqual([undefined, true, true])
    expect(on.waitingFor(runId)).toBe("question 2")
    // New words of the first question are now the newest.
    held[0]!.say("question 1, still")
    expect(on.waitingFor(runId)).toBe("question 1, still")
    held[0]!.end()
    await vi.waitFor(() => expect(on.waitingFor(runId)).toBe("question 2"))
    held[1]!.end()
    expect((await on.whenFinished(runId))).toBe("completed")
    expect(on.waitingFor(runId)).toBeUndefined()
    expect(events).toEqual(["question 1", "question 2", "question 1, still", "question 2", null, "completed"])
  })
})
