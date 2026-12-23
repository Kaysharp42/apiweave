import { BrowserWindow, nativeTheme } from "electron"
import path from "node:path"
import { Worker } from "node:worker_threads"
import { openPreparedDatabase, type InitializedDatabase } from "../core/db/connection"
import type { DatabaseUsage } from "../core/db/usage"
import { getLogger } from "../core/logging/logger"
import { windowColors } from "./window_chrome"

const log = getLogger("database")

function databaseWorker(request: string | { readonly usageOf: string }): Worker {
  const file = path.join(__dirname, "database-worker.cjs").replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`)
  return new Worker(file, { workerData: request })
}

/** What Settings › Storage shows of the database, measured off the main thread. */
export function readStorageUsage(databasePath: string): Promise<DatabaseUsage> {
  return new Promise((resolve, reject) => {
    const worker = databaseWorker({ usageOf: databasePath })
    worker.once("message", resolve)
    worker.once("error", reject)
    worker.once("exit", (code) => reject(new Error(`Database usage worker exited without a result (${code})`)))
  })
}

function progressWindow(upgrading: boolean): BrowserWindow {
  const colors = windowColors(nativeTheme.shouldUseDarkColors ? "dark" : "light")
  const win = new BrowserWindow({
    width: 420, height: 160, useContentSize: true, show: false,
    resizable: false, autoHideMenuBar: true, backgroundColor: colors.background,
    webPreferences: { sandbox: true, javascript: false },
  })
  win.setMenu(null)
  win.on("close", (event) => event.preventDefault())
  win.once("ready-to-show", () => win.show())
  const heading = upgrading ? "Upgrading your database…" : "Checking your database…"
  const html = `<meta charset="utf-8"><title>APIWeave</title>
    <style>body{margin:28px;background:${colors.background};color:${colors.symbols};font:14px system-ui}
    h1{font-size:18px}progress{width:100%}</style>
    <h1>${heading}</h1><p>Keep APIWeave open. Large databases can take a few minutes.</p>
    <progress aria-label="${heading}"></progress>`
  void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`).catch((error) => {
    if (!win.isDestroyed()) log.warn("Could not display database progress", error)
  })
  return win
}

export async function startDatabase(userDataPath: string, hidden: boolean): Promise<{
  database: InitializedDatabase
  progress: BrowserWindow | undefined
}> {
  const worker = databaseWorker(userDataPath)
  let progress: BrowserWindow | undefined
  const timer = setTimeout(() => {
    if (!hidden) progress = progressWindow(false)
  }, 500)
  type Prepared = Pick<InitializedDatabase, "databasePath" | "schemaVersion">
  try {
    const prepared = await new Promise<Prepared>((resolve, reject) => {
      let result: Prepared | undefined
      worker.on("message", (message: string | Int32Array | Prepared) => {
        if (typeof message === "string") {
          log.info(message)
        } else if (message instanceof Int32Array) {
          clearTimeout(timer)
          const resume = (): void => {
            Atomics.store(message, 0, 1)
            Atomics.notify(message, 0)
          }
          if (hidden) return resume()
          const checking = progress
          progress = progressWindow(true)
          progress.once("ready-to-show", resume)
          checking?.destroy()
        } else {
          result = message
        }
      })
      worker.once("error", reject)
      worker.once("exit", (code) => {
        if (code === 0 && result) resolve(result)
        else reject(new Error(`Database startup worker exited unexpectedly (${code})`))
      })
    })
    return { database: openPreparedDatabase(prepared.databasePath, prepared.schemaVersion), progress }
  } finally {
    clearTimeout(timer)
  }
}
