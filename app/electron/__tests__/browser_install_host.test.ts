import { spawn, type ChildProcess } from "node:child_process"
import fs from "node:fs"
import http, { type Server } from "node:http"
import { createRequire } from "node:module"
import type { AddressInfo, Socket } from "node:net"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import type { BrowserInstallReply } from "../../core/browser/install_protocol"
import { installedFirefox } from "../../core/runner/browser/installed_firefox"

const appDir = path.resolve(__dirname, "..", "..")
const hostPath = path.join(__dirname, "..", "browser_install_host.ts")
const zips = new Map<string, Buffer>([
  ["firefox", fs.readFileSync(path.join(__dirname, "fixtures", "tiny_firefox.zip"))],
  ["winldd", fs.readFileSync(path.join(__dirname, "fixtures", "tiny_winldd.zip"))],
])
const requireFromHere = createRequire(__filename)

type HostMessage = BrowserInstallReply | { readonly type: "ready" }

interface DownloadServer {
  readonly url: string
  readonly requests: string[]
  close(): Promise<void>
}

/** The file a download URL asks for: Playwright's `/builds/<file>/<revision>/<archive>` layout. */
function askedFile(url: string): string | undefined {
  return /^\/builds\/([^/]+)\//.exec(url)?.[1]
}

async function startServer(options: { readonly slow?: boolean } = {}): Promise<DownloadServer> {
  const requests: string[] = []
  const sockets = new Set<Socket>()
  const server: Server = http.createServer((request, response) => {
    const url = request.url ?? ""
    requests.push(url)
    const zip = zips.get(askedFile(url) ?? "")
    if (zip === undefined) {
      response.writeHead(404).end()
      return
    }
    response.writeHead(200, { "content-type": "application/zip", "content-length": String(zip.length) })
    if (options.slow !== true) {
      response.end(zip)
      return
    }
    const half = Math.floor(zip.length / 2)
    response.write(zip.subarray(0, half))
    const timer = setTimeout(() => {
      if (!response.destroyed) response.end(zip.subarray(half))
    }, 10_000)
    response.once("close", () => clearTimeout(timer))
  })
  server.on("connection", (socket) => {
    sockets.add(socket)
    socket.on("close", () => sockets.delete(socket))
    socket.on("error", () => socket.destroy())
  })
  server.on("clientError", (_error, socket) => socket.destroy())
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const port = (server.address() as AddressInfo).port
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: async () => {
      for (const socket of sockets) socket.destroy()
      sockets.clear()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}

class MessageQueue {
  private readonly queue: HostMessage[] = []
  private readonly waiters: Array<{
    readonly predicate: (message: HostMessage) => boolean
    readonly resolve: (message: HostMessage) => void
    readonly reject: (error: Error) => void
    readonly timer: ReturnType<typeof setTimeout>
  }> = []

  public constructor(child: ChildProcess) {
    child.on("message", (message: unknown) => this.push(message as HostMessage))
    child.once("exit", (code, signal) => {
      for (const waiter of this.waiters.splice(0)) {
        clearTimeout(waiter.timer)
        waiter.reject(new Error(`host exited (${code ?? signal ?? "unknown"}) before replying`))
      }
    })
  }

  public waitFor(predicate: (message: HostMessage) => boolean, timeoutMs = 30_000): Promise<HostMessage> {
    const index = this.queue.findIndex(predicate)
    if (index >= 0) return Promise.resolve(this.queue.splice(index, 1)[0]!)
    return new Promise((resolve, reject) => {
      const waiter = {
        predicate,
        resolve: (message: HostMessage) => {
          clearTimeout(waiter.timer)
          resolve(message)
        },
        reject,
        timer: setTimeout(() => {
          this.waiters.splice(this.waiters.indexOf(waiter), 1)
          reject(new Error("timed out waiting for the install host"))
        }, timeoutMs),
      }
      this.waiters.push(waiter)
    })
  }

  private push(message: HostMessage): void {
    const index = this.waiters.findIndex((waiter) => waiter.predicate(message))
    if (index >= 0) {
      const [waiter] = this.waiters.splice(index, 1)
      waiter?.resolve(message)
      return
    }
    this.queue.push(message)
  }
}

/** Starts the host as a plain Node child with the same fake parent port Electron gives a utility process. */
function startHost(): { readonly child: ChildProcess; readonly messages: MessageQueue } {
  const script = `
    Object.defineProperty(process, "parentPort", {
      configurable: true,
      value: {
        postMessage: (message) => process.send(message),
        once: (event, listener) => {
          if (event === "message") process.once("message", (data) => listener({ data }));
        },
      },
    });
    require(${JSON.stringify(requireFromHere.resolve("tsx/cjs"))});
    require(${JSON.stringify(hostPath)});
    process.send({ type: "ready" });
  `
  const child = spawn(process.execPath, ["-e", script], {
    cwd: appDir,
    stdio: ["ignore", "ignore", "pipe", "ipc"],
  })
  child.stderr?.resume()
  return { child, messages: new MessageQueue(child) }
}

function markerExists(directory: string): boolean {
  if (!fs.existsSync(directory)) return false
  return fs.readdirSync(directory, { withFileTypes: true }).some((entry) => {
    if (entry.name === "INSTALLATION_COMPLETE") return true
    return entry.isDirectory() && markerExists(path.join(directory, entry.name))
  })
}

function waitForExit(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve()
  return new Promise((resolve) => child.once("exit", () => resolve()))
}

const tempDirs: string[] = []
const children: ChildProcess[] = []
const servers: DownloadServer[] = []

function tempDir(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-browser-install-host-"))
  tempDirs.push(directory)
  return directory
}

afterEach(async () => {
  for (const child of children.splice(0)) {
    child.kill("SIGKILL")
    await waitForExit(child)
  }
  for (const server of servers.splice(0)) await server.close()
  for (const directory of tempDirs.splice(0)) fs.rmSync(directory, { recursive: true, force: true })
})

describe("browser install host", () => {
  it("installs Firefox into its folder from a local server", async () => {
    const server = await startServer()
    servers.push(server)
    const browsersDir = tempDir()
    const { child, messages } = startHost()
    children.push(child)
    await messages.waitFor((message) => message.type === "ready")
    child.send({
      type: "install",
      browsersDir,
      env: {
        PLAYWRIGHT_DOWNLOAD_HOST: server.url,
        NO_PROXY: "*",
        PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: "1",
        npm_config_playwright_skip_browser_download: "true",
      },
    })

    expect(await messages.waitFor((message) => message.type === "installed" || message.type === "failed")).toEqual({ type: "installed" })
    await waitForExit(child)
    // On Windows Playwright first fetches winldd, its dependency checker, then Firefox.
    expect(server.requests.map(askedFile)).toEqual(process.platform === "win32" ? ["winldd", "firefox"] : ["firefox"])
    const executable = installedFirefox(browsersDir)
    expect(executable).toBeDefined()
    expect(fs.existsSync(executable!)).toBe(true)
    expect(markerExists(browsersDir)).toBe(true)
    fs.rmSync(executable!)
    expect(installedFirefox(browsersDir)).toBeUndefined()
  })

  it("leaves nothing launchable when the host is cancelled mid-download", async () => {
    const server = await startServer({ slow: true })
    servers.push(server)
    const browsersDir = tempDir()
    const { child, messages } = startHost()
    children.push(child)
    await messages.waitFor((message) => message.type === "ready")
    child.send({ type: "install", browsersDir, env: { PLAYWRIGHT_DOWNLOAD_HOST: server.url, NO_PROXY: "*" } })

    await messages.waitFor((message) => message.type === "progress" && message.percent < 100)
    child.kill("SIGKILL")
    await waitForExit(child)

    expect(markerExists(browsersDir)).toBe(false)
    expect(installedFirefox(browsersDir)).toBeUndefined()
  })
})
