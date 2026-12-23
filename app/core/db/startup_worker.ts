import { parentPort, workerData } from "node:worker_threads"
import { initDatabase } from "./connection"
import { readDatabaseUsageFromFile } from "./usage"

/**
 * The database's worker thread, with one job per start: a data folder (a
 * string) prepares the database before the app opens it; `{ usageOf }` measures
 * an open one for Settings › Storage.
 */
const request: string | { readonly usageOf: string } = workerData
const port = parentPort!

if (typeof request === "string") {
  const db = initDatabase({
    userDataPath: request,
    log: (message) => port.postMessage(message),
    beforeUpgrade() {
      // Only the worker waits for the window's first paint. A failed renderer
      // must never hold up a backup indefinitely.
      const ready = new Int32Array(new SharedArrayBuffer(4))
      port.postMessage(ready)
      Atomics.wait(ready, 0, 0, 5000)
    },
  })
  db.close()
  port.postMessage({ databasePath: db.databasePath, schemaVersion: db.schemaVersion })
} else {
  port.postMessage(readDatabaseUsageFromFile(request.usageOf))
}
