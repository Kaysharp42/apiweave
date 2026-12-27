import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { FOOTAGE_MIME } from "@shared/browser/footage_file"
import { generateId } from "../id"
import type { ExecutorDeps, RunArtifactInput } from "../runner/executor"

type Skip = Parameters<NonNullable<ExecutorDeps["onFootageSkipped"]>>

export const isDiskFull = (error: unknown): boolean => ["ENOSPC", "EDQUOT"].includes((error as NodeJS.ErrnoException | null)?.code ?? "")

/**
 * The run's screenshots and footage as files in a private temporary folder,
 * until everything is written. The run itself lives in an in-memory database,
 * and pictures held there would grow with every iteration.
 *
 * Footage is by far the largest of them, so on a full disk it is what goes:
 * the screenshots, the reports and what else is written are worth more.
 */
export class ArtifactFiles {
  // mkdtemp makes the folder readable by its owner only.
  private readonly dir = fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-run-"))
  private readonly mimes = new Map<string, string>()
  private readonly skipped = new Map<string, Skip[2]>()
  private full = false

  /** Throws when the file cannot be written; the step then says its screenshot was not stored. */
  public save({ mime, body }: Pick<RunArtifactInput, "mime" | "body">): string {
    const isFootage = mime === FOOTAGE_MIME
    if (isFootage && this.full) throw new Error("the disk is full")
    const id = generateId()
    try {
      this.write(id, body)
    } catch (error) {
      if (!isDiskFull(error)) throw error
      const freed = this.dropFootage()
      if (isFootage || !freed) throw error
      this.write(id, body)
    }
    this.mimes.set(id, mime)
    return id
  }

  /** The picture, and the file that holds it. */
  public get(id: string): { readonly mime: string; readonly body: Buffer; readonly file: string } | undefined {
    const mime = this.mimes.get(id)
    const file = path.join(this.dir, id)
    return mime === undefined ? undefined : { mime, body: fs.readFileSync(file), file }
  }

  public skip(...[runId, nodeId, reason]: Skip): void {
    this.skipped.set(`${runId}/${nodeId}`, reason)
  }

  public whySkipped(runId: string, nodeId: string): Skip[2] | undefined {
    return this.skipped.get(`${runId}/${nodeId}`)
  }

  /** Gives up the footage, now and from here on, for the room it takes. False when there was none. */
  public dropFootage(): boolean {
    this.full = true
    const footage = [...this.mimes].filter(([, mime]) => mime === FOOTAGE_MIME)
    for (const [id] of footage) {
      fs.rmSync(path.join(this.dir, id), { force: true })
      this.mimes.delete(id)
    }
    return footage.length > 0
  }

  public get droppedFootage(): boolean {
    return this.full
  }

  public remove(): void {
    try {
      fs.rmSync(this.dir, { recursive: true, force: true, maxRetries: 3 })
    } catch {
      // A file another program holds open must not change the exit code of the tests.
    }
  }

  private write(id: string, body: Buffer): void {
    const file = path.join(this.dir, id)
    try {
      fs.writeFileSync(file, body)
    } catch (error) {
      // What was written of it would keep the disk full.
      fs.rmSync(file, { force: true })
      throw error
    }
  }
}
