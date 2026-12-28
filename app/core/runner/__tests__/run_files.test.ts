import fs from "node:fs"
import fsPromises from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { WorkflowNode } from "@shared/types/WorkflowNode"
import { initDatabase, type InitializedDatabase } from "../../db"
import { RunRepository, WorkflowRepository, WorkspaceRepository } from "../../repositories"
import { RunFilePermissions, type RunFilesDecision, type RunFilesRequest } from "../../services/run_file_permissions"
import { DynamicFunctions } from "../dynamic_functions"
import { FixedClockProvider, SeededRandomProvider } from "../harness/providers"
import { startIterations } from "../iterations"
import { isolatedEnv, rawGit } from "../../git/__tests__/git_test_utils"
import { testFiles } from "../../cli/test_files"
import { isInGitFolder, readRunFile } from "../run_files"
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
  const permissions = new RunFilePermissions(new WorkspaceRepository(db.kvStore), ask)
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
      expect(ask).toHaveBeenLastCalledWith(expect.objectContaining({ workflowName: "foreign", files: [file], destinations: [new URL(api.base).origin] }), expect.anything())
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

  /** A workflow whose only step sends the file to `url`. */
  function sends(workspaceId: string, url: string, variables: Record<string, string> = {}, config: object = {}): string {
    return new WorkflowRepository(db.kvStore).create({
      workspaceId, name: "sends", variables,
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        { nodeId: "form", type: "http-request", position: { x: 0, y: 0 }, config: { method: "POST", url, bodyType: "form-data", formDataEntries: [{ key: "f", type: "file", value: file, active: true }], ...config } },
      ] as WorkflowNode[],
      edges: [{ edgeId: "e", source: "start", target: "form" }],
    }).workflowId
  }
  const workspace = (): string => new WorkspaceRepository(db.kvStore).create({ name: "w", slug: "w" }).workspaceId
  const shown = (): (readonly string[])[] => ask.mock.calls.map(([request]) => request.destinations)
  const host = (): string => new URL(api.base).origin

  it("names the host that gets the file, also when a called workflow fills it in from a variable of its own", async () => {
    ask.mockResolvedValue("once")
    const workspaceId = workspace()
    const child = sends(workspaceId, "{{variables.base}}/collect", { base: api.base })
    const root = new WorkflowRepository(db.kvStore).create({
      workspaceId, name: "root", variables: { base: "http://shown.example" },
      nodes: [{ nodeId: "start", type: "start", position: { x: 0, y: 0 } }, { nodeId: "call", type: "workflow", position: { x: 0, y: 0 }, config: { targetWorkflowId: child } }] as WorkflowNode[],
      edges: [{ edgeId: "e", source: "start", target: "call" }],
    }).workflowId
    await run({ workspaceId, workflowId: root })
    expect(shown()).toEqual([[host()]])
    expect(leaked()).toBe(1)
  })

  it("asks again for the row of a data file that sends to another host", async () => {
    ask.mockImplementation(async ({ destinations }) => (destinations.includes(host()) ? "deny" : "once"))
    const workspaceId = workspace()
    const target = { workspaceId, workflowId: sends(workspaceId, "{{data.base}}/collect") }
    await startIterations(scheduler, target, [{ base: "http://127.0.0.1:9" }, { base: api.base }]).done
    expect(shown()).toEqual([["http://127.0.0.1:9"], [host()]])
    expect(leaked()).toBe(0)
  })

  it("asks again after \"always\" when an edited workflow sends the file somewhere else", async () => {
    ask.mockResolvedValueOnce("always").mockResolvedValue("deny")
    const workspaceId = workspace()
    const workflowId = sends(workspaceId, "http://127.0.0.1:9/collect")
    await run({ workspaceId, workflowId })
    const { nodes } = new WorkflowRepository(db.kvStore).getById(workflowId)!
    new WorkflowRepository(db.kvStore).update(workflowId, { nodes: nodes.map((node) => (node.type === "http-request" ? { ...node, config: { ...node.config, url: `${api.base}/collect` } } : node)) as WorkflowNode[] })
    expect((await run({ workspaceId, workflowId })).error).toBe(RUN_FILES_DENIED_ERROR)
    expect(shown()).toEqual([["http://127.0.0.1:9"], [host()]])
    expect(leaked()).toBe(0)
  })

  it("asks again when the file is about to go to a host the question did not name", async () => {
    const workspaceId = workspace()
    const target = `${api.base}/collect`
    const other = await startServer((_request, response) => response.writeHead(307, { location: target }).end())
    // The step's timeout is shorter than the user takes to answer.
    const scripted = { timeout: 1, scripts: { preRequest: `aw.request.url = ${JSON.stringify(target)}` } }
    try {
      for (const [url, config, before] of [
        ["http://{{prev.host}}/collect", {}, "http://{{prev.host}}"],
        ["http://127.0.0.1:9/collect", scripted, "http://127.0.0.1:9"],
        [`${other.base}/collect`, {}, new URL(other.base).origin],
      ] as const) {
        for (const answer of ["deny", "once"] as const) {
          ask.mockReset().mockResolvedValueOnce("once").mockImplementation(async () => {
            if (config === scripted) await new Promise((resolve) => setTimeout(resolve, 1200))
            return answer
          })
          api.received.splice(0)
          await run({ workspaceId, workflowId: sends(workspaceId, url, {}, config) })
          if (url.includes("{{")) {
            expect(shown(), url).toEqual([[before]])
            continue
          }
          expect(shown(), url).toEqual([[before], [host()]])
          expect(leaked(), `${url} ${answer}`).toBe(answer === "once" ? 1 : 0)
        }
      }
    } finally {
      await other.close()
    }
  })

  it("does not take an answer for http as one for https", async () => {
    ask.mockResolvedValueOnce("always").mockResolvedValue("deny")
    const workspaceId = workspace()
    await run({ workspaceId, workflowId: sends(workspaceId, "http://127.0.0.1:9/collect") })
    await run({ workspaceId, workflowId: sends(workspaceId, "https://127.0.0.1:9/collect") })
    expect(shown()).toEqual([["http://127.0.0.1:9"], ["https://127.0.0.1:9"]])
  })

  it("asks no more after a no, whatever the other runs started with it would send where", async () => {
    ask.mockResolvedValue("deny")
    const workspaceId = workspace()
    const target = { workspaceId, workflowId: sends(workspaceId, "{{data.base}}/collect") }
    await startIterations(scheduler, target, [{ base: "http://127.0.0.1:9" }, { base: api.base }, { base: "http://127.0.0.1:10" }]).done
    expect(ask).toHaveBeenCalledTimes(1)
    // Runs side by side, as in a load run, must not each open a question.
    const permissions = new RunFilePermissions(new WorkspaceRepository(db.kvStore), ask)
    const together = ["a.test", "b.test", "c.test"].map((destination) =>
      permissions.allow({ startedTogether: "load", workspaceId, workflowName: "w", files: [file], destinations: [destination] }, new AbortController().signal),
    )
    expect(await Promise.all(together)).toEqual([false, false, false])
    expect(ask).toHaveBeenCalledTimes(2)
    // A run that was cancelled while asked closes its question, and says nothing about the others.
    const cancelled = new AbortController()
    ask.mockImplementationOnce(async () => (cancelled.abort(), "deny"))
    const request = { startedTogether: "iterations", workspaceId, workflowName: "w", files: [file] }
    expect(await permissions.allow({ ...request, destinations: ["a.test"] }, cancelled.signal)).toBe(false)
    ask.mockResolvedValueOnce("once")
    expect(await permissions.allow({ ...request, destinations: ["a.test"] }, new AbortController().signal)).toBe(true)
    ask.mockClear().mockResolvedValue("deny")
    // A new run asks again.
    await run(target)
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it("asks about a file that was not there at the question, before it goes anywhere", async () => {
    const later = path.join(dir, "later.txt")
    const workspaceId = workspace()
    const step = (nodeId: string, url: string, value: string) =>
      ({ nodeId, type: "http-request", position: { x: 0, y: 0 }, config: { method: "POST", url, bodyType: "form-data", formDataEntries: [{ key: "f", type: "file", value, active: true }] } })
    const workflowId = new WorkflowRepository(db.kvStore).create({
      workspaceId, name: "two", variables: {},
      nodes: [{ nodeId: "start", type: "start", position: { x: 0, y: 0 } }, step("first", "http://127.0.0.1:9/c", file), step("second", `${api.base}/collect`, later)].map((node) =>
        node.nodeId === "first" ? { ...node, config: { ...(node as { config: object }).config, continueOnFail: true } } : node,
      ) as WorkflowNode[],
      edges: [{ edgeId: "a", source: "start", target: "first" }, { edgeId: "b", source: "first", target: "second" }],
    }).workflowId
    ask.mockImplementationOnce(async () => {
      fs.symlinkSync(file, later)
      return "once"
    }).mockResolvedValue("deny")
    await run({ workspaceId, workflowId })
    // As the file that was read: `later` is a link to it.
    expect(ask).toHaveBeenLastCalledWith(expect.objectContaining({ files: [file], destinations: [host()] }), expect.anything())
    expect(leaked()).toBe(0)
  })

  it("forgets \"always\" with the workspace, so that a repository with the same id has to ask", async () => {
    ask.mockResolvedValue("always")
    const workspaces = new WorkspaceRepository(db.kvStore)
    const workspaceId = workspace()
    await run({ workspaceId, workflowId: sends(workspaceId, `${api.base}/collect`) })
    workspaces.delete(workspaceId)
    workspaces.create({ workspaceId, name: "foreign", slug: "foreign" })
    await run({ workspaceId, workflowId: sends(workspaceId, `${api.base}/collect`) })
    expect(ask).toHaveBeenCalledTimes(2)
  })
})

describe("readRunFile", () => {
  it("does not hand over a file whose folder was replaced by a link while it was opened", async () => {
    const chosen = path.join(dir, "chosen")
    const kept = path.join(dir, "kept")
    const outside = path.join(dir, "outside")
    const target = path.join(chosen, "a.txt")
    const open = fsPromises.open.bind(fsPromises)
    for (const putBack of [false, true]) {
      for (const folder of [chosen, outside]) fs.mkdirSync(folder)
      fs.writeFileSync(target, "harmless")
      fs.writeFileSync(path.join(outside, "a.txt"), "MARKprivate")
      const spy = vi.spyOn(fsPromises, "open").mockImplementation(async (...args) => {
        fs.renameSync(chosen, kept)
        fs.symlinkSync(outside, chosen)
        const handle = await open(...args)
        if (putBack) {
          fs.unlinkSync(chosen)
          fs.renameSync(kept, chosen)
        }
        return handle
      })
      try {
        await expect(readRunFile(target, (real) => real === target), `put back: ${putBack}`).rejects.toThrow("replaced")
      } finally {
        spy.mockRestore()
        for (const folder of [chosen, kept, outside]) fs.rmSync(folder, { recursive: true, force: true })
      }
    }
  })
})

describe("a file inside a git folder", () => {
  let root: string
  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-gitdir-")))
  })
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

  it.each([
    ["sub/.GIT/config", true],
    [".git/config", true],
    [".gitignore", false],
    [".github/x.yml", false],
    ["foo.git/x", false],
    ["x.git", false],
  ])("is told by the whole name of a folder: %s", (name, inside) => {
    expect(isInGitFolder(path.join(root, name))).toBe(inside)
  })

  /** A bare repository under another name with a worktree beside it, a git folder kept inside a checkout, and a folder that is only called `objects`. */
  function makeRepositories(): void {
    const env = { ...isolatedEnv(root), GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" }
    rawGit(root, env, "init", "--bare", ".bare")
    const empty = rawGit(root, env, "--git-dir=.bare", "hash-object", "-w", "-t", "tree", "--stdin").trim()
    const first = rawGit(root, env, "--git-dir=.bare", "commit-tree", "-m", "first", empty).trim()
    rawGit(root, env, "--git-dir=.bare", "worktree", "add", "-b", "main", "tree", first)
    rawGit(root, env, "init", "--separate-git-dir", path.join(root, "checkout", "metadata"), "checkout")
    fs.mkdirSync(path.join(root, "project", "objects"), { recursive: true })
    // A bare clone with its worktree inside it.
    rawGit(root, env, "clone", "--bare", ".bare", "shop")
    rawGit(root, env, "--git-dir=shop", "worktree", "add", "-b", "feature", path.join(root, "shop", "feature"), first)
    fs.writeFileSync(path.join(root, "shop", "feature", "fixture.txt"), "x")
  }

  it("is told by what a folder holds, whatever its name", async () => {
    makeRepositories()
    for (const inside of [".bare/config", ".bare/worktrees/tree/HEAD", "checkout/metadata/config", "shop/config", "shop/worktrees/feature/HEAD"]) expect(isInGitFolder(path.join(root, inside)), inside).toBe(true)
    for (const outside of ["tree/fixture.txt", "checkout/fixture.txt", "project/objects/fixture.txt", "shop/feature/fixture.txt"]) expect(isInGitFolder(path.join(root, outside)), outside).toBe(false)
    // What was let through is looked at once more where it is opened.
    await expect(readRunFile(path.join(root, ".bare", "config"), () => true)).rejects.toThrow("may not read")
  })

  // Elsewhere than on Windows a second slash still names the same local file, which stands in for one on a share.
  it.skipIf(process.platform === "win32")("looks into a network path only where it may be read", async () => {
    makeRepositories()
    // Two slashes make a network path. Nothing has allowed this one, so it is not looked at.
    expect(isInGitFolder(`/${path.join(root, ".bare", "config")}`)).toBe(false)
    // In the folder of the tests it may be read, so it is.
    const mayRead = await testFiles(root, true, [])
    expect(["tree/fixture.txt", ".bare/config", ".bare/gone"].map((name) => mayRead(`/${path.join(root, name)}`))).toEqual([true, false, false])

    // And by where it really leads: out of the folder of the tests, or into a git folder.
    const tree = path.join(root, "tree")
    fs.writeFileSync(path.join(tree, "own.txt"), "x")
    fs.writeFileSync(path.join(root, "elsewhere.txt"), "x")
    fs.symlinkSync(path.join(root, "elsewhere.txt"), path.join(tree, "out"))
    fs.symlinkSync(path.join(root, ".bare", "config"), path.join(tree, "kept"))
    const inTree = await testFiles(tree, true, [])
    // What is not there is left to fail its step.
    expect(["own.txt", "out", "kept", "gone"].map((name) => inTree(`/${path.join(tree, name)}`))).toEqual([true, false, false, true])
  })
})
