import type { ChildProcessWithoutNullStreams } from "node:child_process"
import fs from "node:fs"
import http from "node:http"
import net, { type AddressInfo } from "node:net"
import os from "node:os"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { signIn } from "./browser"
import { bundleHost, startHostProgram } from "./host_program"

let dir: string
let server: http.Server
const children: ChildProcessWithoutNullStreams[] = []
/** A git remote that takes a connection and never says anything. */
let silent: net.Server
const silentSockets = new Set<net.Socket>()
const received: { url: string; header: string | string[] | undefined }[] = []

beforeAll(async () => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-host-")))
  await bundleHost(dir)
  fs.mkdirSync(path.join(dir, "interface"))
  fs.writeFileSync(path.join(dir, "interface", "index.html"), "<!doctype html><title>the interface</title>")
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

async function startProgram(data: string, env: Readonly<Record<string, string>> = {}) {
  const host = await startHostProgram(dir, path.join(dir, data), path.join(dir, "interface"), env)
  children.push(host.child)
  return host
}

describe("the web interface hosted by Node.js alone", () => {
  it("refuses a sign-in after it was killed and started again, when sign-ins end with it", async () => {
    const env = { HOST_SIGN_INS_END_WITH_HOST: "1" }
    const first = await startProgram("sign-ins", env)
    const browser = await signIn(first.link)
    // Signed in: with a page memory the answer holds it.
    expect(await browser.session()).toBe(200)
    first.child.kill("SIGKILL")
    await first.exited

    const second = await startProgram("sign-ins", env)
    // The same address, so only the sign-in can be what is refused.
    expect(new URL(second.link).origin).toBe(browser.origin)
    expect(await browser.session()).toBe(401)
    second.stop()
    await second.exited
  })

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
    // As when the test that started it is gone: the input just closes.
    again.child.stdin.end()
    expect(await again.exited, again.output()).toBe(0)
  }, 40_000)
})
