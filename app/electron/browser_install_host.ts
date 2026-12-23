import { EventEmitter } from "node:events"
import fs from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import tls from "node:tls"
import { isMainThread, parentPort as threadPort, workerData, Worker } from "node:worker_threads"
import type { MessagePortMain } from "electron"
import { describeInstallError, type FirefoxInstallFailure } from "../core/browser/install_failure"
import type { BrowserInstallReply, BrowserInstallRequest } from "../core/browser/install_protocol"

const requireFromHere = createRequire(__filename)

interface DownloadWorkerData {
  readonly modulePath: string
  readonly ca?: readonly string[]
}

interface DownloadWorkerMessage {
  readonly method?: unknown
  readonly params?: unknown
}

interface WorkerTracking {
  lastPercent: number
  failure?: FirefoxInstallFailure
}

interface ForkOptions {
  readonly ca: readonly string[] | undefined
  readonly tracking: WorkerTracking
  readonly send: (reply: BrowserInstallReply) => void
}

/**
 * The install host: an Electron `utilityProcess` forked by `BrowserInstaller`,
 * built to `dist/desktop/browser-install-host.cjs`. Electron's runAsNode fuse
 * is disabled in packaged builds, so Playwright's installer cannot run in
 * Node mode. The main thread here patches `child_process.fork` in this process
 * only to start this same file as a worker thread, where it runs Playwright's
 * own downloader; then it calls the registry installer for Firefox. Nothing
 * writes the shared Playwright cache: `PLAYWRIGHT_BROWSERS_PATH`, the temp
 * variables and the folder's creation exist only in this process.
 */
if (!isMainThread) {
  runDownloadWorker()
} else {
  const parentPort = process.parentPort as MessagePortMain | null | undefined
  if (parentPort !== null && parentPort !== undefined) {
    parentPort.once("message", (event) => {
      void runHostInstall(event.data as BrowserInstallRequest, (reply) => parentPort.postMessage(reply))
    })
  }
}

function configureCa(ca: readonly string[] | undefined): void {
  if (ca !== undefined && ca.length > 0) tls.setDefaultCACertificates([...ca])
}

function bridgeWorkerProcess(port: NonNullable<typeof threadPort>): void {
  const workerProcess = process as NodeJS.Process & { send: (message: unknown) => boolean }
  workerProcess.send = (message: unknown) => {
    port.postMessage(message)
    return true
  }
  port.on("message", (message: unknown) => (process as unknown as EventEmitter).emit("message", message))
  // Playwright's downloader reports its failure by printing the error before exiting.
  console.error = (error: unknown) => {
    port.postMessage({ method: "failed", params: describeInstallError(error) })
  }
}

function runDownloadWorker(): void {
  const { modulePath, ca } = workerData as DownloadWorkerData
  configureCa(ca)
  const port = threadPort
  if (port === null) throw new Error("browser install worker has no parent port")
  bridgeWorkerProcess(port)
  try {
    requireFromHere(modulePath)
  } catch (error) {
    port.postMessage({ method: "failed", params: describeInstallError(error) })
    process.exit(1)
  }
}

function spawnDownloadWorker(modulePath: string, ca: readonly string[] | undefined): Worker {
  const value: DownloadWorkerData = { modulePath, ...(ca === undefined ? {} : { ca: [...ca] }) }
  // From TypeScript source (vitest and the host's own tests) load this file
  // through tsx; the packaged bundle runs as the .cjs beside main.cjs.
  if (__filename.endsWith(".ts")) {
    return new Worker(`require("tsx/cjs"); require(${JSON.stringify(__filename)})`, { eval: true, workerData: value })
  }
  return new Worker(__filename, { workerData: value })
}

// fallow-ignore-next-line complexity -- parses Playwright's downloader progress message; the host test downloads through this file in a child process, which static coverage cannot see.
function progressPercent(message: unknown): number | undefined {
  const entry = message as DownloadWorkerMessage
  if (entry.method !== "progress") return undefined
  const params = entry.params as { readonly done?: unknown; readonly total?: unknown } | undefined
  const done = params?.done
  const total = params?.total
  if (typeof done !== "number" || typeof total !== "number" || total <= 0) return undefined
  return Math.min(100, Math.max(0, Math.floor((done / total) * 100)))
}

// fallow-ignore-next-line complexity -- narrows Playwright's worker message to the two safe fields the host forwards; exercised through the child-process host test.
function failureFromWorker(message: unknown): FirefoxInstallFailure | undefined {
  const entry = message as DownloadWorkerMessage
  if (entry.method !== "failed") return undefined
  const params = entry.params as FirefoxInstallFailure | undefined
  return {
    ...(typeof params?.code === "string" ? { code: params.code } : {}),
    ...(typeof params?.status === "number" ? { status: params.status } : {}),
  }
}

function onDownloadMessage(message: unknown, tracking: WorkerTracking, send: (reply: BrowserInstallReply) => void): void {
  const percent = progressPercent(message)
  if (percent !== undefined) {
    if (percent !== tracking.lastPercent) {
      tracking.lastPercent = percent
      send({ type: "progress", percent })
    }
    return
  }
  const failure = failureFromWorker(message)
  if (failure !== undefined) tracking.failure = failure
}

function installFork(options: ForkOptions): void {
  const fork = (modulePath: string): Worker & { send(message: unknown): boolean } => {
    const worker = spawnDownloadWorker(modulePath, options.ca)
    worker.on("message", (message: unknown) => onDownloadMessage(message, options.tracking, options.send))
    worker.on("error", (error) => {
      options.tracking.failure = describeInstallError(error)
    })
    return Object.assign(worker, {
      send: (message: unknown) => {
        worker.postMessage(message)
        return true
      },
    })
  }
  const childProcess = requireFromHere("child_process") as { fork: typeof fork }
  childProcess.fork = fork
}

function installRequest(value: unknown): BrowserInstallRequest {
  if (typeof value !== "object" || value === null || (value as { readonly type?: unknown }).type !== "install") {
    throw new Error("invalid install request")
  }
  return value as BrowserInstallRequest
}

function prepareFolder(browsersDir: string): string {
  if (typeof browsersDir !== "string" || browsersDir === "") throw new Error("invalid browsers folder")
  const download = path.join(browsersDir, ".download")
  fs.rmSync(download, { recursive: true, force: true })
  fs.mkdirSync(browsersDir, { recursive: true })
  fs.mkdirSync(download, { recursive: true })
  return download
}

function registryInstaller(): (browsers: readonly string[]) => Promise<unknown> {
  const bundle = requireFromHere("playwright-core/lib/coreBundle") as {
    readonly registry?: { readonly installBrowsersForNpmInstall?: (browsers: readonly string[]) => Promise<unknown> }
  }
  const install = bundle.registry?.installBrowsersForNpmInstall
  if (typeof install !== "function") {
    throw new Error("playwright-core/lib/coreBundle no longer exports registry.installBrowsersForNpmInstall")
  }
  return install
}

function failureReply(details: FirefoxInstallFailure): BrowserInstallReply {
  const reply: { type: "failed"; code?: string; status?: number } = { type: "failed" }
  if (details.code !== undefined) reply.code = details.code
  if (details.status !== undefined) reply.status = details.status
  return reply
}

async function runHostInstall(request: BrowserInstallRequest, send: (reply: BrowserInstallReply) => void): Promise<void> {
  const tracking: WorkerTracking = { lastPercent: -1 }
  try {
    const { browsersDir, env, ca } = installRequest(request)
    const download = prepareFolder(browsersDir)
    Object.assign(process.env, env, {
      PLAYWRIGHT_BROWSERS_PATH: browsersDir,
      PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: "0",
      npm_config_playwright_skip_browser_download: "0",
      TMPDIR: download,
      TEMP: download,
      TMP: download,
    })
    installFork({ ca, tracking, send })
    await registryInstaller()(["firefox"])
    send({ type: "installed" })
  } catch (error) {
    send(failureReply(tracking.failure ?? describeInstallError(error)))
  } finally {
    setTimeout(() => process.exit(0), 50)
  }
}
