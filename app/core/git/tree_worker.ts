import { parentPort } from "node:worker_threads"
import { setAppName } from "@shared/utils/appName"
import { AppError } from "../ipc/errors"
import { inProcessTreeWork } from "./git_tree_work"
import type { TreeWorkerReply, TreeWorkerRequest } from "./tree_worker_client"

/**
 * The git tree worker thread (see `TreeWorkerClient`). It is bundled on its own
 * and opens no database: the main thread reads and writes every row.
 */
const port = parentPort!

port.on("message", async ({ id, op, args, name }: TreeWorkerRequest) => {
  setAppName(name)
  try {
    const run = inProcessTreeWork[op] as (...values: unknown[]) => Promise<unknown>
    port.postMessage({ id, value: await run(...args) } satisfies TreeWorkerReply)
  } catch (error) {
    const { message, stack } = error instanceof Error ? error : new Error(String(error))
    const code = error instanceof AppError ? error.code : undefined
    port.postMessage({ id, error: { message, stack, code } } satisfies TreeWorkerReply)
  }
})
