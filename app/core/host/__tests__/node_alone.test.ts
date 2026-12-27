import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process"
import fs from "node:fs"
import http from "node:http"
import type { AddressInfo } from "node:net"
import os from "node:os"
import path from "node:path"
import { build, type Plugin } from "esbuild"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { signIn } from "./browser"

const APP = path.resolve(__dirname, "../../..")
const { dependencies } = JSON.parse(fs.readFileSync(path.join(APP, "package.json"), "utf8")) as { dependencies: Record<string, string> }

let dir: string
let server: http.Server
let child: ChildProcessWithoutNullStreams | undefined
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
}, 60_000)

afterAll(() => {
  child?.kill()
  server?.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

describe("the web interface hosted by Node.js alone", () => {
  it("creates, changes and runs a workflow, keeps its history, and ends by itself when stopped", async () => {
    const started = spawn(process.execPath, [path.join(dir, "host.cjs"), path.join(dir, "data"), path.join(dir, "interface"), path.join(dir, "git-worker.cjs")], {
      env: { ...process.env, NODE_PATH: path.join(APP, "node_modules"), GIT_CONFIG_GLOBAL: path.join(dir, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1" },
    })
    child = started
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

    const browser = await signIn(link)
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

    started.stdin.write("stop\n")
    expect(await exited, output).toBe(0)
    expect(output).toContain("STOPPED")
    await expect(browser.session()).rejects.toThrow("ECONNREFUSED")
  }, 30_000)
})
