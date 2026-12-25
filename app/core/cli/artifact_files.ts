import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { generateId } from "../id"
import type { RunArtifactInput } from "../runner/executor"

/**
 * The run's screenshots as files in a private temporary folder, until the
 * reports are written. The run itself lives in an in-memory database, and
 * pictures held there would grow with every iteration.
 */
export class ArtifactFiles {
  // mkdtemp makes the folder readable by its owner only.
  private readonly dir = fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-run-"))
  private readonly mimes = new Map<string, string>()

  /** Throws when the file cannot be written; the step then says its screenshot was not stored. */
  public save({ mime, body }: Pick<RunArtifactInput, "mime" | "body">): string {
    const id = generateId()
    fs.writeFileSync(path.join(this.dir, id), body)
    this.mimes.set(id, mime)
    return id
  }

  public get(id: string): { readonly mime: string; readonly body: Buffer } | undefined {
    const mime = this.mimes.get(id)
    return mime === undefined ? undefined : { mime, body: fs.readFileSync(path.join(this.dir, id)) }
  }

  public remove(): void {
    try {
      fs.rmSync(this.dir, { recursive: true, force: true, maxRetries: 3 })
    } catch {
      // A file another program holds open must not change the exit code of the tests.
    }
  }
}
