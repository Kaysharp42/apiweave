import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process"
import fs from "node:fs"
import http from "node:http"
import net, { type AddressInfo } from "node:net"
import os from "node:os"
import path from "node:path"
import { build, type Plugin } from "esbuild"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { signIn } from "./browser"

const APP = path.resolve(__dirname, "../../..")
const { dependencies } = JSON.parse(fs.readFileSync(path.join(APP, "package.json"), "utf8")) as { dependencies: Record<string, string> }

let dir: string
let server: http.Server
const children: ChildProcessWithoutNullStreams[] = []
/** A git remote that takes a connection and never says anything. */
let silent: net.Server
const silentSockets = new Set<net.Socket>()
const received: { url: string; header: string | string[] | undefined }[] = []

const noElectron: Plugin = {
  name: "no-electron",
  setup(bundle) {
    bundle.onResolve({ filter: /^electron(\/|$)/ }, (args) => ({ errors: [{ text: `the host must not import electron (imported by ${args.importer})` }] }))
  },
}

const bundle = (entry: string, file: string) =>
  build({
    absWorkingDir: APP,
    entryPoints: [entry],
    outfile: path.join(dir, file),
    bundle: true,
    platform: "node",
    format: "cjs",
    tsconfig: "tsconfig.desktop.json",
    external: ["electron", ...Object.keys(dependencies)],
    alias: { "jsonc-parser": "jsonc-parser/lib/esm/main.js" },
    supported: { "dynamic-import": false },
    plugins: [noElectron],
    logLevel: "silent",
  })

beforeAll(async () => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-host-")))
  await Promise.all([
    bundle("core/host/__tests__/node_host_program.ts", "host.cjs"),
    bundle("core/git/tree_worker.ts", "git-worker.cjs"),
    bundle("core/runner/script_worker.ts", "script-worker.cjs"),
  ])
  fs.cpSync(path.join(APP, "core/db/migrations"), path.join(dir, "migrations"), { recursive: true })
  fs.mkdirSync(path.join(dir, "interface"))
  fs.writeFileSync(path.join(dir, "interface", "index.html"), "<!doctype html><title>the interface</title>")
  fs.writeFileSync(path.join(dir, "gitconfig"), "[user]\n\tname = Test\n\temail = test@example.invalid\n")
  server = http.createServer((request, response) => {
    received.push({ url: request.url ?? "", header: request.headers["x-from-script"] })
    response.end("{}")
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  silent = net.createServer((socket) => {
    silentSockets.add(socket)
    socket.on("error", () => undefined)
    socket.on("close", () => silentSockets.delete(socket))
    socket.resume()
  })
  await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve))
}, 60_000)

afterAll(() => {
  for (const child of children) child.kill("SIGKILL")
  for (const socket of silentSockets) socket.destroy()
  silent?.close()
  server?.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

/** Runs the host of `node_host_program.ts` on the folder `data`, until it has printed its sign-in link. */
async function startProgram(data: string) {
  const started = spawn(process.execPath, [path.join(dir, "host.cjs"), path.join(dir, data), path.join(dir, "interface"), path.join(dir, "git-worker.cjs")], {
    env: { ...process.env, NODE_PATH: path.join(APP, "node_modules"), GIT_CONFIG_GLOBAL: path.join(dir, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1" },
  })
  children.push(started)
  let output = ""
  started.stdout.on("data", (chunk) => (output += String(chunk)))
  started.stderr.on("data", (chunk) => (output += String(chunk)))
  const exited = new Promise<number | null>((resolve) => started.on("exit", resolve))
  const link = await new Promise<string>((resolve, reject) => {
    started.stdout.on("data", () => {
      const found = /^SIGN_IN (\S+)$/m.exec(output)?.[1]
      if (found !== undefined) resolve(found)
    })
    void exited.then((code) => reject(new Error(`the host ended with ${code}:\n${output}`)))
  })
  return { link, exited, output: () => output, stop: () => void started.stdin.write("stop\n") }
}

describe("the web interface hosted by Node.js alone", () => {
  it("creates, changes and runs a workflow, keeps its history, and ends by itself when stopped", async () => {
    const host = await startProgram("data")

    const browser = await signIn(host.link)
    expect(new URL(browser.origin).hostname).toBe("node-host.localhost")
    const { workspaceId } = await browser.invoke<{ workspaceId: string }>("workspaces", "create", { name: "Team", slug: "team" })
    const api = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const nodes = (url: string, scripts: object) => [
      { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
      { nodeId: "get", type: "http-request", position: { x: 200, y: 0 }, config: { method: "GET", url, ...scripts } },
    ]
    const edges = [{ edgeId: "e", source: "start", target: "get" }]
    const { workflowId } = await browser.invoke<{ workflowId: string }>("workflows", "create", { workspaceId, name: "First", nodes: nodes(`${api}/before`, {}), edges })
    await browser.invoke("workflows", "update", {
      workspaceId,
      workflowId,
      name: "Changed",
      nodes: nodes(`${api}/after`, { scripts: { preRequest: "aw.request.headers['x-from-script'] = 'yes'" } }),
      edges,
    })
    const { runId } = await browser.invoke<{ runId: string }>("runs", "create", { workspaceId, workflowId })
    expect(await browser.invoke("runs", "wait", { workspaceId, runId, waitMs: 10_000 })).toMatchObject({ status: "completed" })
    expect(received).toEqual([{ url: "/after", header: "yes" }])

    // The history is written through the git worker the host named.
    await browser.call("git:track", workspaceId)
    expect(await browser.call("git:status", workspaceId)).toMatchObject({ tracked: true, lastCommit: expect.anything(), lastError: null })

    host.stop()
    expect(await host.exited, host.output()).toBe(0)
    expect(host.output()).toContain("STOPPED")
    await expect(browser.session()).rejects.toThrow("ECONNREFUSED")
  }, 30_000)

  it("ends git that waits for a remote which never answers, and its own process, when stopped", async () => {
    const host = await startProgram("waiting")
    const browser = await signIn(host.link)
    const { workspaceId } = await browser.invoke<{ workspaceId: string }>("workspaces", "create", { name: "Team", slug: "team" })
    await browser.call("git:track", workspaceId)
    // A branch is not switched or made under a run: this one stays in its step.
    const { workflowId } = await browser.invoke<{ workflowId: string }>("workflows", "create", {
      workspaceId,
      name: "Waits",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        { nodeId: "wait", type: "delay", position: { x: 0, y: 0 }, config: { duration: 60_000 } },
      ],
      edges: [{ edgeId: "e", source: "start", target: "wait" }],
    })
    await browser.invoke("runs", "create", { workspaceId, workflowId })
    await expect(browser.call("git:createBranch", workspaceId, "other", null)).rejects.toThrow("A run is in progress")

    const remote = `https://127.0.0.1:${(silent.address() as AddressInfo).port}/team/tests.git`
    for (const call of [browser.call("git:connectRemote", workspaceId, remote, null), browser.call("git:openFromGit", remote, null)]) {
      void call.catch(() => undefined)
    }
    await vi.waitFor(() => expect(silentSockets.size).toBe(2), { timeout: 10_000 })

    const stopping = Date.now()
    host.stop()
    expect(await host.exited, host.output()).toBe(0)
    expect(Date.now() - stopping).toBeLessThan(4_000)
    // git's helper is gone with it: nobody is connected to the remote any more.
    await vi.waitFor(() => expect(silentSockets.size).toBe(0))

    // And the folder is free for the next start.
    const again = await startProgram("waiting")
    const browserAgain = await signIn(again.link)
    expect(await browserAgain.invoke("workspaces", "get", { workspaceId })).toMatchObject({ name: "Team" })
    again.stop()
    expect(await again.exited, again.output()).toBe(0)
  }, 40_000)
})
