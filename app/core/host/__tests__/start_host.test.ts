import { execFileSync } from "node:child_process"
import fs from "node:fs"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import tls from "node:tls"
import { pathToFileURL } from "node:url"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { GitSyncService } from "../../git/git_sync_service"
import { RUN_FILES_DENIED_ERROR, RunScheduler } from "../../runner/scheduler"
import { BrowserRecordingService, StorageService } from "../../services"
import { WEB_CONTENT_SECURITY_POLICY } from "../../web/content_security"
import { WebHost } from "../../web"
import { PrivilegedCalls } from "../privileged_calls"
import { startHost, type Host, type HostOptions } from "../start_host"
import { send, signIn } from "./browser"
import { CALLS, callsOfTheInterface, LEFT_OUT, ROUTER } from "./host_calls"

let dir: string
const hosts: Host[] = []

beforeAll(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-host-")))
  fs.writeFileSync(path.join(dir, "index.html"), "<!doctype html>")
})
afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.stop()))
  vi.restoreAllMocks()
})
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

async function start(name: string, options: Partial<HostOptions> = {}): Promise<Host> {
  const host = await startHost({
    dataDir: path.join(dir, name),
    interfaceDir: dir,
    gitWorkerFile: path.join(dir, "git-worker.cjs"),
    version: "0.0.0-test",
    name,
    signedOutText: "Run <the program> again.",
    browserOnThisComputer: false,
    openExternal: async () => undefined,
    openFolder: async () => undefined,
    ...options,
  })
  hosts.push(host)
  return host
}

describe("a host of the web interface", () => {
  it("does not start on a Node.js that cannot trust a CA, and makes no folder", async () => {
    const dataDir = path.join(dir, "old-node")
    const { getCACertificates } = tls
    tls.getCACertificates = undefined as never
    try {
      await expect(start("old-node")).rejects.toThrow("A host needs Node.js 22.15 or newer")
    } finally {
      tls.getCACertificates = getCACertificates
    }
    expect(fs.existsSync(dataDir)).toBe(false)
  })

  it("has a decision for every call the interface can make: a host answers it, or its page leaves the feature out", () => {
    const leftOut = Object.values(LEFT_OUT).flat()
    expect(leftOut.filter((channel) => CALLS.includes(channel))).toEqual([])
    expect(callsOfTheInterface().filter((channel) => !CALLS.includes(channel) && !leftOut.includes(channel))).toEqual([])
  })

  it("takes a certificate path from a browser only when the browser is on this computer", async () => {
    const ca = path.join(dir, "ca.pem")
    fs.writeFileSync(ca, tls.rootCertificates[0]!)
    const settings = { proxyUrl: "", proxyBypass: "", proxyUsername: "", useSystemCa: true, caCertificateFiles: [] as string[], clientCertificates: [] as object[] }
    const open = async (browserOnThisComputer: boolean) => {
      await Promise.all(hosts.splice(0).map((host) => host.stop()))
      const host = await start("certificates", { browserOnThisComputer })
      const browser = await signIn(host.signInUrl())
      const page = await send(browser.origin, "/", { headers: { Cookie: "" } })
      return { browser, offered: /<meta name="apiweave-offers" content="([^"]*)"/.exec(page.body)?.[1] ?? "" }
    }
    fs.writeFileSync(path.join(dir, "index.html"), "<head></head>")

    const near = await open(true)
    expect(await near.browser.call("network:save", { settings: { ...settings, caCertificateFiles: [ca] } })).toMatchObject({ settings: { caCertificateFiles: [ca] } })

    expect(near.offered.split(" ")).toContain("local-paths")

    const far = await open(false)
    expect(far.offered.split(" ")).not.toContain("local-paths")
    expect(await far.browser.call("network:get")).toMatchObject({ settings: { caCertificateFiles: [] } })
    for (const named of [
      { caCertificateFiles: [ca] },
      { clientCertificates: [{ id: "1", host: "a.example", certFile: ca, keyFile: "", pfxFile: "" }] },
      { clientCertificates: [{ id: "1", host: "a.example", certFile: "", keyFile: ca, pfxFile: "" }] },
      { clientCertificates: [{ id: "1", host: "a.example", certFile: "", keyFile: "", pfxFile: ca }] },
    ]) {
      await expect(far.browser.call("network:save", { settings: { ...settings, ...named } })).rejects.toThrow("takes no certificate file path")
    }
    await far.browser.call("network:save", { settings: { ...settings, proxyUrl: "http://proxy.invalid:3128" } })

    // The CA set on the computer itself outlasts a save from elsewhere.
    const again = await open(true)
    expect(await again.browser.call("network:get")).toMatchObject({ settings: { proxyUrl: "http://proxy.invalid:3128", caCertificateFiles: [ca] } })
  })

  it("takes a git address on its own disk only from a browser on this computer", async () => {
    const remote = path.join(dir, "on-disk.git")
    execFileSync("git", ["init", "--bare", remote], { stdio: "ignore" })
    const url = pathToFileURL(remote).href
    const near = await signIn((await start("git-near", { browserOnThisComputer: true })).signInUrl())
    expect(await near.call("git:listRemoteBranches", url)).toMatchObject({ branches: [] })

    const far = await signIn((await start("git-far")).signInUrl())
    const { workspaceId } = await far.invoke<{ workspaceId: string }>("workspaces", "create", { name: "Team", slug: "team" })
    for (const call of [["git:listRemoteBranches", url], ["git:openFromGit", url], ["git:connectRemote", workspaceId, url], ["git:openFromGit", remote]] as const) {
      await expect(far.call(...call), call.join(" ")).rejects.toThrow("This host takes a remote URL")
    }
  })

  it("never sends its own key in a run, and lets a file that is not there fail its step only for a browser on this computer", async () => {
    const runFiles = { folder: () => undefined, ask: async () => true }
    const open = async (name: string, browserOnThisComputer: boolean) => {
      const browser = await signIn((await start(name, { browserOnThisComputer, runFiles })).signInUrl())
      const { workspaceId } = await browser.invoke<{ workspaceId: string }>("workspaces", "create", { name: "Team", slug: "team" })
      return { browser, workspaceId }
    }
    const errorOf = async (file: string, { browser, workspaceId }: Awaited<ReturnType<typeof open>>): Promise<unknown> => {
      const { workflowId } = await browser.invoke<{ workflowId: string }>("workflows", "create", {
        workspaceId,
        name: file,
        nodes: [
          { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
          { nodeId: "send", type: "http-request", position: { x: 0, y: 0 }, config: { method: "POST", url: "http://127.0.0.1:9/", bodyType: "binary", fileUploads: [{ name: "f", type: "path", value: file, fieldName: "f" }] } },
        ],
        edges: [{ edgeId: "e", source: "start", target: "send" }],
      })
      const { runId } = await browser.invoke<{ runId: string }>("runs", "create", { workspaceId, workflowId })
      await browser.invoke("runs", "wait", { workspaceId, runId, waitMs: 10_000 })
      const { error, results } = await browser.invoke<{ error: unknown; results: { nodeId: string; error?: unknown }[] }>("runs", "get", { workspaceId, runId })
      // A run that was refused says why on itself; one whose step failed, on the step.
      return results.find((result) => result.nodeId === "send")?.error ?? error
    }

    const far = await open("keys", false)
    const key = path.join(dir, "keys", "keyfile.json")
    expect(fs.existsSync(key)).toBe(true)
    expect(await errorOf(key, far)).toBe(RUN_FILES_DENIED_ERROR)
    expect(await errorOf(path.join(dir, "not-there.txt"), far)).toBe(RUN_FILES_DENIED_ERROR)
    expect(await errorOf(path.join(dir, "not-there.txt"), await open("keys-near", true))).toBe("Request configuration invalid")
  })

  it("tells the page it sends files by path only when it can be asked about them", async () => {
    const offered = async (name: string, options: Partial<HostOptions>) => {
      const { origin } = await signIn((await start(name, options)).signInUrl())
      return /<meta name="apiweave-offers" content="([^"]*)"/.exec((await send(origin, "/")).body)?.[1]
    }
    fs.writeFileSync(path.join(dir, "index.html"), "<head></head>")

    expect(await offered("asks", { openFolder: undefined, runFiles: { folder: () => undefined, ask: async () => false } })).toBe("auto-commit-start run-files")
    expect(await offered("asks-nothing", {})).toBe("auto-commit-start folder-window")
  })

  it("refuses to show its data folder when it can show none", async () => {
    const browser = await signIn((await start("no-window", { openFolder: undefined })).signInUrl())

    await expect(browser.invoke("app", "revealDataFolder")).rejects.toThrow()
  })

  it("starts history by hand when told to, and tells the page", async () => {
    fs.writeFileSync(path.join(dir, "index.html"), "<head></head>")
    const browser = await signIn((await start("by-hand", { gitStart: "manual" })).signInUrl())
    const { workspaceId } = await browser.invoke<{ workspaceId: string }>("workspaces", "create", { name: "Team", slug: "team" })

    expect(await browser.call("git:track", workspaceId)).toMatchObject({ mode: "manual", uncommitted: true, lastCommit: null })
    expect((await send(browser.origin, "/")).body).toContain('content="folder-window"')
  })

  it("keeps what the page remembers where the host says, and tells it to a signed-in browser only", async () => {
    fs.writeFileSync(path.join(dir, "index.html"), "<head></head>")
    let stored: string | undefined = JSON.stringify({ defaultEnvironment: "env-1", "web.state": "no", themePreference: 7 })
    let full = false
    const memory = {
      read: () => stored,
      write: (text: string) => {
        if (full) throw new Error("disk full")
        stored = text
      },
    }
    const browser = await signIn((await start("memory", { memory })).signInUrl())
    const session = (headers: Record<string, string>) => send(browser.origin, "/api/session", { headers })
    const told = async () => JSON.parse((await session({ Authorization: `Bearer ${browser.token}` })).body) as unknown
    const remember = (key: string, value: string | null) => browser.invoke("app", "remember", { key, value })

    // What the store holds that is no key of the page's, or no text, is not handed on.
    expect(await told()).toEqual({ defaultEnvironment: "env-1" })
    expect((await session({})).status).toBe(401)
    expect((await send(browser.origin, "/")).body).not.toContain("env-1")

    await remember("apiweave:v1:navigation", "{}")
    await remember("defaultEnvironment", null)
    expect(await told()).toEqual({ "apiweave:v1:navigation": "{}" })

    await expect(remember("web.state", "{}")).rejects.toThrow()
    await expect(remember("defaultEnvironment", "x".repeat(65_537))).rejects.toThrow()
    full = true
    await expect(remember("defaultEnvironment", "env-2")).rejects.toThrow()
    expect(await told()).toEqual({ "apiweave:v1:navigation": "{}" })

    // Three values of the longest fit in the whole, and a fourth does not.
    full = false
    const longest = "x".repeat(65_536)
    for (const tip of ["a", "b", "c"]) await remember(`apiweave.panelTips.seen.${tip}`, longest)
    await expect(remember("apiweave.panelTips.seen.d", longest)).rejects.toThrow()
  })

  it("wears the name and the logo its host gives it, in the pages and in what its core says", async () => {
    fs.writeFileSync(path.join(dir, "index.html"), "<head><title>APIWeave - Visual API Test Workflows</title></head>")
    const logo = path.join(dir, "logo.svg")
    fs.writeFileSync(logo, '<svg xmlns="http://www.w3.org/2000/svg"/>')
    const host = await start("branded", { brand: { name: 'Z"$&<co>', logo } })
    const browser = await signIn(host.signInUrl())
    const get = (at: string) => send(browser.origin, at, { headers: { Cookie: "" } })
    const written = "Z&#34;$&#38;&#60;co&#62;"

    const page = (await get("/")).body
    expect(page).toContain(`<meta name="apiweave-name" content="${written}">`)
    expect(page).toContain(`<title>${written}</title>`)
    expect((await get("/signed-out")).body).toContain(`<title>Sign in to ${written}</title>`)
    for (const at of ["/apiweave.svg", "/apiweave-small.svg", "/apiweave.png", "/favicon.ico"]) {
      expect(await get(at), at).toMatchObject({
        body: fs.readFileSync(logo, "utf8"),
        headers: {
          "content-type": "image/svg+xml",
          "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
          "x-content-type-options": "nosniff",
        },
      })
    }
    const { workspaceId } = await browser.invoke<{ workspaceId: string }>("workspaces", "create", { name: "Team", slug: "team" })
    const collection = { requests: [] }
    await expect(browser.invoke("projects", "previewPostman", { workspaceId, collection })).rejects.toThrow('which Z"$&<co> does not import')

    await Promise.all(hosts.splice(0).map((started) => started.stop()))
    const plain = await signIn((await start("unbranded")).signInUrl())
    expect((await send(plain.origin, "/", { headers: { Cookie: "" } })).body).toContain("<title>APIWeave</title>")
  })

  it("registers the calls of this list and refuses any other", async () => {
    const registered = vi.spyOn(PrivilegedCalls.prototype, "handleFrom")
    const host = await start("list")
    const calls = registered.mock.calls.map(([channel]) => channel).sort()
    registered.mockRestore()
    const expected = Object.entries(ROUTER).flatMap(([domain, actions]) => actions.split(" ").map((action) => `${domain}.${action}`))
    expect([...host.router.keys()].sort()).toEqual(expected.sort())
    expect(calls).toEqual(CALLS)

    const browser = await signIn(host.signInUrl())
    for (const channel of ["updates:check", "agents:launchEmbedded", "mcp:enable", "git:listAccounts", "git:signIn", "web:setEnabled", "web:setSignInRequired"]) {
      await expect(browser.call(channel), channel).rejects.toThrow("only available in the desktop app")
    }
    await expect(browser.invoke("branches", "status", { workspaceId: "any" })).rejects.toThrow("branches.status")
    // No account signs in, so no `gh` or `glab` is asked for a token.
    await expect(browser.call("git:listRemoteBranches", "https://github.com/a/b.git", { provider: "github", host: "github.com", login: "a" })).rejects.toThrow(
      "no account service",
    )
  })

  it("keeps its browsers signed in while another host runs on this computer, and answers to its own name only", async () => {
    const first = await start("first")
    const one = await signIn(first.signInUrl())
    const second = await start("second")
    const two = await signIn(second.signInUrl())
    expect([one.origin, two.origin]).toEqual([expect.stringMatching(/^http:\/\/first\.localhost:\d+$/), expect.stringMatching(/^http:\/\/second\.localhost:\d+$/)])
    expect([await one.session(), await two.session()]).toEqual([204, 204])

    const asked = (origin: string, host: string) => send(origin, "/api/session", { headers: { Host: `${host}:${new URL(origin).port}`, Authorization: `Bearer ${one.token}` } })
    expect((await asked(one.origin, "second.localhost")).status).toBe(421)
    expect((await asked(one.origin, "apiweave.localhost")).status).toBe(421)
    expect((await asked(two.origin, "second.localhost")).status).toBe(401)

    // The same port again, so the browser finds its sign-in where it left it.
    await first.stop()
    const again = await start("first")
    expect(new URL(again.signInUrl()).origin).toBe(one.origin)
    expect(await one.session()).toBe(204)
  })

  it("tells a browser that is not signed in what the host says, as text", async () => {
    const host = await start("words")
    const page = await send(new URL(host.signInUrl()).origin, "/signed-out")
    expect(page.body).toContain("Run &#60;the program&#62; again.")
    expect(page.body).not.toContain("desktop app")
  })

  it("refuses a name that is not one label of a host name, before it writes anything", async () => {
    for (const name of ["", "a.b", "-a", "a-", "a b", "evil.example/", "xn--a", "a".repeat(64)]) {
      await expect(start("refused", { name, dataDir: path.join(dir, "refused") }), name).rejects.toThrow("cannot be a host name")
    }
    expect(fs.existsSync(path.join(dir, "refused"))).toBe(false)
  })

  const SVG = '<svg xmlns="http://www.w3.org/2000/svg"/>'

  it.each([
    ["an empty name", "", SVG, "brand.name must be"],
    ["a name of spaces", "   ", SVG, "brand.name must be"],
    ["a name with a line break", "Ze\nd", SVG, "brand.name must be"],
    ["a name of 61 characters", "z".repeat(61), SVG, "brand.name must be"],
    ["a logo that is not there", "Zed", undefined, "ENOENT"],
    ["a page that holds an SVG", "Zed", `<html>${SVG}</html>`, "brand.logo must be"],
    ["an SVG inside a comment", "Zed", `<!-- ${SVG} -->`, "brand.logo must be"],
    ["a logo over 1 MB", "Zed", SVG + " ".repeat(1024 * 1024), "brand.logo must be"],
  ])("refuses %s before it writes anything", async (_what, name, svg, error) => {
    const logo = path.join(dir, "refused.svg")
    fs.rmSync(logo, { force: true })
    if (svg !== undefined) fs.writeFileSync(logo, svg)
    await expect(start("no-brand", { brand: { name, logo } })).rejects.toThrow(error)
    expect(fs.existsSync(path.join(dir, "no-brand"))).toBe(false)
  })

  it("takes a name of 60 characters and a logo as drawing programs write it", async () => {
    const logo = path.join(dir, "drawn.svg")
    const prolog = '\uFEFF<?xml version="1.0"?>\n<!-- made by hand -->\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "svg11.dtd" [<!ENTITY a "b">]>\n'
    fs.writeFileSync(logo, prolog + SVG)
    await expect(start("drawn", { brand: { name: "\u{1F600}".repeat(60), logo } })).resolves.toBeDefined()
  })

  it("keeps the name of the host that runs when another is refused", async () => {
    const logo = path.join(dir, "kept.svg")
    fs.writeFileSync(logo, SVG)
    const running = await start("first", { brand: { name: "One", logo } })
    const second = { brand: { name: "Two", logo } }
    const named = async () => (await send(new URL(running.signInUrl()).origin, "/signed-out")).body

    // Refused at its folder, then only after everything else is open.
    fs.writeFileSync(path.join(dir, "a-file"), "")
    await expect(start("second", { ...second, dataDir: path.join(dir, "a-file") })).rejects.toThrow()
    expect(await named()).toContain("Sign in to One")
    fs.mkdirSync(path.join(dir, "late"))
    fs.writeFileSync(path.join(dir, "late", "keyfile.json"), "damaged")
    await expect(start("late", second)).rejects.toThrow("corrupt")
    expect(await named()).toContain("Sign in to One")
  })

  it("does not wait for an answer about files when it is stopped", async () => {
    const asked: AbortSignal[] = []
    const host = await start("stopped", {
      runFiles: { folder: () => undefined, ask: (_request, signal) => new Promise(() => void asked.push(signal)) },
    })
    const browser = await signIn(host.signInUrl())
    const file = path.join(dir, "private.txt")
    fs.writeFileSync(file, "private")
    const { workspaceId } = await browser.invoke<{ workspaceId: string }>("workspaces", "create", { name: "Team", slug: "team" })
    const { workflowId } = await browser.invoke<{ workflowId: string }>("workflows", "create", {
      workspaceId,
      name: "Sends",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        { nodeId: "send", type: "http-request", position: { x: 0, y: 0 }, config: { method: "POST", url: "http://127.0.0.1:9/", bodyType: "binary", fileUploads: [{ name: "f", type: "path", value: file, fieldName: "f" }] } },
      ],
      edges: [{ edgeId: "e", source: "start", target: "send" }],
    })
    const { runId } = await browser.invoke<{ runId: string }>("runs", "create", { workspaceId, workflowId })
    await vi.waitFor(() => expect(asked).toHaveLength(1))

    // With more patience than this test has, a stop returns only if the run really ends.
    const { shutdown } = RunScheduler.prototype
    vi.spyOn(RunScheduler.prototype, "shutdown").mockImplementation(function (this: RunScheduler) {
      return shutdown.call(this, 60_000)
    })
    let stopped = false
    void host.stop().then(() => (stopped = true))
    await vi.waitFor(() => expect(stopped, "stop waits for the run to end by itself").toBe(true), { timeout: 10_000 })
    expect(asked[0]!.aborted).toBe(true)
    // The word the desktop app has for a run it was quit under.
    const again = await signIn((await start("stopped")).signInUrl())
    expect(await again.invoke("runs", "get", { workspaceId, runId })).toMatchObject({ status: "interrupted" })
  })

  // Windows has no such modes: a folder under the user's profile is the user's.
  it.skipIf(process.platform === "win32")("keeps what it stores from the other users of the computer", async () => {
    const mode = (file: string) => (fs.statSync(file).mode & 0o777).toString(8)
    const mask = process.umask(0o022)
    try {
      const made = path.join(dir, "made")
      await start("made")
      expect([mode(made), mode(path.join(made, "apiweave.db")), mode(path.join(made, "apiweave.db-wal"))]).toEqual(["700", "600", "600"])

      // A folder that was there stays as it is, and what holds data in it is private all the same.
      const there = path.join(dir, "there")
      fs.mkdirSync(there)
      await start("there")
      const held = ["apiweave.db", "apiweave.db-wal", "git", "backups"].map((name) => mode(path.join(there, name)))
      expect([mode(there), ...held]).toEqual(["755", "600", "600", "700", "700"])
    } finally {
      process.umask(mask)
    }
  })

  it("sends the page with its policy, and starts version history", async () => {
    const started = vi.spyOn(GitSyncService.prototype, "start")
    const host = await start("page")
    const page = await send(new URL(host.signInUrl()).origin, "/")
    expect(page.headers["content-security-policy"]).toBe(WEB_CONTENT_SECURITY_POLICY)
    expect(started).toHaveBeenCalledOnce()
  })

  it("lets the recording tab answer before it is cut off, and leaves nothing open when it stops", async () => {
    let tabDuringShutdown: number | undefined
    const end = BrowserRecordingService.prototype.shutdown
    const host = await start("ending")
    const browser = await signIn(host.signInUrl())
    const recording = vi.spyOn(BrowserRecordingService.prototype, "shutdown").mockImplementation(async function (this: BrowserRecordingService) {
      tabDuringShutdown = await browser.session()
      return end.call(this)
    })
    const storage = vi.spyOn(StorageService.prototype, "dispose")
    await host.stop()
    expect(recording).toHaveBeenCalledOnce()
    expect(tabDuringShutdown).toBe(204)
    expect(storage).toHaveBeenCalledOnce()
    // Closed, not left: SQLite removes its write log with the last connection.
    expect(fs.existsSync(path.join(dir, "ending", "apiweave.db-wal"))).toBe(false)
  })

  it("leaves nothing open when it cannot start, so that it can be started again", async () => {
    const storage = vi.spyOn(StorageService.prototype, "start")
    const wal = path.join(dir, "broken", "apiweave.db-wal")
    fs.mkdirSync(path.join(dir, "broken"))
    fs.writeFileSync(path.join(dir, "broken", "keyfile.json"), "damaged")
    await expect(start("broken")).rejects.toThrow("corrupt")
    expect(fs.existsSync(wal)).toBe(false)
    expect(storage).not.toHaveBeenCalled()
    fs.rmSync(path.join(dir, "broken", "keyfile.json"))

    // One that fails late, when everything else is running already.
    const disposed = [vi.spyOn(StorageService.prototype, "dispose"), vi.spyOn(GitSyncService.prototype, "dispose")]
    vi.spyOn(WebHost.prototype, "start").mockRejectedValueOnce(new Error("no port"))
    await expect(start("broken")).rejects.toThrow("no port")
    for (const spy of disposed) expect(spy).toHaveBeenCalledOnce()
    expect(fs.existsSync(wal)).toBe(false)

    await expect(start("broken")).resolves.toBeDefined()
  })

  it("ends a sign-in that waits for the browser when it stops", async () => {
    let opened = ""
    const host = await start("oauth", { openExternal: async (url) => void (opened = url) })
    const browser = await signIn(host.signInUrl())
    const { workspaceId } = await browser.invoke<{ workspaceId: string }>("workspaces", "create", { name: "Team", slug: "team" })
    const oauth2 = { grantType: "authorization_code", authorizationUrl: "http://127.0.0.1:9/authorize", tokenUrl: "http://127.0.0.1:9/token", clientId: "c", tokenSecret: "{{secrets.TOKEN}}" }
    void browser.call("oauth:authorize", { workspaceId, environmentId: null, oauth2 }).catch(() => undefined)
    await vi.waitFor(() => expect(opened).not.toBe(""))
    const callback = Number(new URL(new URL(opened).searchParams.get("redirect_uri")!).port)

    await host.stop()
    const refused = await new Promise<string>((resolve) => {
      const socket = net.connect(callback, "127.0.0.1", () => resolve("still listening"))
      socket.on("error", (error: NodeJS.ErrnoException) => resolve(error.code ?? ""))
    })
    expect(refused).toBe("ECONNREFUSED")
  })
})
