import path from "node:path"
import { Worker } from "node:worker_threads"
import { afterEach, describe, expect, it } from "vitest"
import { setAppName } from "@shared/utils/appName"
import { ValidationError } from "../../ipc/errors"
import { inProcessTreeWork } from "../git_tree_work"
import { TreeWorkerClient } from "../tree_worker_client"

/** The real worker's source, under the loader the script worker's tests use. */
function realWorker(): Worker {
  const entry = JSON.stringify(path.join(__dirname, "..", "tree_worker.ts"))
  return new Worker(`require("tsx/cjs"); require(${entry})`, { eval: true })
}

const at = "2026-01-01T00:00:00.000Z"
const RECORDS = {
  workspace: { workspaceId: "ws-1", slug: "acme", name: "Acme", description: null, isPersonal: false, createdAt: at, updatedAt: at },
  projects: [],
  workflows: [],
  environments: [],
  presets: [],
}

const clients: TreeWorkerClient[] = []
function client(spawn: () => Worker): TreeWorkerClient {
  const work = new TreeWorkerClient(spawn)
  clients.push(work)
  return work
}

afterEach(() => {
  for (const work of clients.splice(0)) work.dispose()
})

describe("TreeWorkerClient", () => {
  it("serializes and parses as the calling thread does, and keeps the class of what was refused", async () => {
    const work = client(realWorker)

    const files = await work.serialize(RECORDS)

    expect(files).toEqual(await inProcessTreeWork.serialize(RECORDS))
    expect(await work.parse(files)).toEqual(await inProcessTreeWork.parse(files))
    const refused = await work.parse(new Map()).catch((error: unknown) => error)
    expect(refused).toBeInstanceOf(ValidationError)
    expect(refused).toMatchObject(await inProcessTreeWork.parse(new Map()).catch(({ code, message }: ValidationError) => ({ code, message })))
  }, 30_000)

  it("says the name the product has by now in what the worker refuses", async () => {
    const work = client(realWorker)
    const files = await work.serialize(RECORDS)
    const newer = new Map(files).set(".apiweave/format.json", files.get(".apiweave/format.json")!.replace(/"version": \d+/, '"version": 999'))
    setAppName("Zed")
    try {
      await expect(work.parse(newer)).rejects.toThrow("This was saved by a newer version. Update Zed.")
    } finally {
      setAppName(undefined)
    }
  }, 30_000)

  it("fails the call of a worker that dies, and starts another for the next", async () => {
    let started = 0
    const work = client(() =>
      started++ === 0
        ? new Worker(`require("node:worker_threads").parentPort.once("message", () => { throw new Error("boom") })`, { eval: true })
        : realWorker(),
    )

    await expect(work.serialize(RECORDS)).rejects.toThrow("The git worker stopped: boom")
    expect((await work.serialize(RECORDS)).has("workspace.json")).toBe(true)
  }, 30_000)
})
