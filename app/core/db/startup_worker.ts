import { parentPort, workerData } from "node:worker_threads"
import { initDatabase } from "./connection"

const userDataPath: string = workerData
const port = parentPort!
const db = initDatabase({
  userDataPath,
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
