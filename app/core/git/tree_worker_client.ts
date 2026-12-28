import type { Worker } from "node:worker_threads"
import type { ContractErrorCode } from "@shared/contract/errors"
import { AppError, ConflictError, NotFoundError, ValidationError } from "../ipc/errors"
import type { GitTreeWork } from "./git_tree_work"
import { appName } from "@shared/utils/appName"

export interface TreeWorkerRequest {
  readonly id: number
  readonly op: "serialize" | "parse" | "merge"
  readonly args: readonly unknown[]
  /** The worker is a thread of its own: it has to be told what the product is called. */
  readonly name: string
}

export type TreeWorkerReply =
  | { readonly id: number; readonly value: unknown }
  | { readonly id: number; readonly error: { readonly message: string; readonly stack: string | undefined; readonly code: ContractErrorCode | undefined } }

interface PendingCall {
  readonly resolve: (value: never) => void
  readonly reject: (error: Error) => void
}

const closedMessage = (): string => `${appName()} is closing, so the git worker was stopped.`

/** The classes callers test for, by the code each one carries. */
const ERROR_CLASSES: Partial<Record<ContractErrorCode, new (message: string) => AppError>> = {
  validation: ValidationError,
  not_found: NotFoundError,
  conflict: ConflictError,
}

/** The error the worker threw, as its class and with the stack it was thrown from. */
function revive({ message, stack, code }: Extract<TreeWorkerReply, { error: unknown }>["error"]): Error {
  const known = code === undefined ? undefined : ERROR_CLASSES[code]
  const error = known !== undefined ? new known(message) : code === undefined ? new Error(message) : new AppError(code, message)
  if (stack !== undefined) error.stack = stack
  return error
}

/**
 * {@link GitTreeWork} on a worker thread, started by the first call and reused.
 * A worker that fails to start or dies fails the calls it was given, and the
 * next call starts another: nothing waits on a worker that is gone.
 */
export class TreeWorkerClient implements GitTreeWork {
  private worker: Worker | undefined
  private readonly pending = new Map<number, PendingCall>()
  private lastId = 0
  private disposed = false

  public constructor(private readonly spawn: () => Worker) {}

  public readonly serialize: GitTreeWork["serialize"] = (records) => this.call("serialize", [records])
  public readonly parse: GitTreeWork["parse"] = (files) => this.call("parse", [files])
  public readonly merge: GitTreeWork["merge"] = (base, ours, theirs, picks) => this.call("merge", [base, ours, theirs, picks])

  public dispose(): void {
    this.disposed = true
    const worker = this.worker
    this.worker = undefined
    this.rejectAll(new Error(closedMessage()))
    void worker?.terminate()
  }

  /** Posts before returning: the arguments are copied as they are now. */
  private call<T>(op: TreeWorkerRequest["op"], args: readonly unknown[]): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (this.disposed) throw new Error(closedMessage())
      const worker = this.worker ?? this.start()
      const id = ++this.lastId
      worker.postMessage({ id, op, args, name: appName() } satisfies TreeWorkerRequest)
      this.pending.set(id, { resolve, reject })
    })
  }

  private start(): Worker {
    const worker = this.spawn()
    const failed = (reason: string): void => {
      // A worker already replaced has nothing left to fail.
      if (this.worker !== worker) return
      this.worker = undefined
      this.rejectAll(new Error(`The git worker stopped: ${reason}`))
    }
    worker.on("message", (reply: TreeWorkerReply) => {
      const call = this.pending.get(reply.id)
      this.pending.delete(reply.id)
      if ("error" in reply) call?.reject(revive(reply.error))
      else call?.resolve(reply.value as never)
    })
    worker.on("error", (error) => failed(error.message))
    worker.on("exit", (code) => failed(`exit code ${code}`))
    // Idle, it must not keep the app running; after the listeners, which ref it.
    worker.unref()
    this.worker = worker
    return worker
  }

  private rejectAll(error: Error): void {
    const calls = [...this.pending.values()]
    this.pending.clear()
    for (const call of calls) call.reject(error)
  }
}
