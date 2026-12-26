import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import { createGzip } from "node:zlib"

const BLOCK = 512

/** A file of the bundle, as its manifest lists it. */
interface BundleFile {
  readonly path: string
  readonly size: number
  readonly sha256: string
  readonly mediaType: string
}

/**
 * The files of a run bundle, kept in a private temporary folder until they are
 * written as one archive: the manifest comes first in it and needs the hash of
 * every other file, and pictures would not all fit in memory.
 */
export class BundleFiles {
  private readonly dir = fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-bundle-"))
  private readonly files: BundleFile[] = []
  /** Where the bytes of each file are. */
  private readonly sources: string[] = []

  private readonly blobs = new Set<string>()

  public addJson(name: string, value: unknown): void {
    const body = Buffer.from(JSON.stringify(value), "utf8")
    this.add(name, body, sha256Of(body), "application/json")
  }

  /**
   * A picture or a long text, named by its hash and kept once. Returns the hash.
   * `file` already holds `body` and stays until the archive is written: it is
   * read from there, so that pictures are not on disk twice.
   */
  public addBlob(body: Buffer, mediaType: string, file?: string): string {
    const sha256 = sha256Of(body)
    if (!this.blobs.has(sha256)) this.add(`blobs/${sha256}`, body, sha256, mediaType, file)
    this.blobs.add(sha256)
    return sha256
  }

  private add(name: string, body: Buffer, sha256: string, mediaType: string, file?: string): void {
    const source = file ?? path.join(this.dir, String(this.files.length))
    if (file === undefined) fs.writeFileSync(source, body)
    this.sources.push(source)
    this.files.push({ path: name, size: body.length, sha256, mediaType })
  }

  /** The archive, at `target` only once it is complete. `manifest` gets the list of the other files. */
  public async write(target: string, manifest: (files: readonly BundleFile[]) => unknown): Promise<void> {
    const partial = partialOf(target)
    try {
      await pipeline(Readable.from(this.blocks(Buffer.from(JSON.stringify(manifest(this.files)), "utf8"))), createGzip(), fs.createWriteStream(partial))
      fs.renameSync(partial, target)
    } catch (error) {
      fs.rmSync(partial, { force: true })
      throw error
    }
  }

  public remove(): void {
    try {
      fs.rmSync(this.dir, { recursive: true, force: true, maxRetries: 3 })
    } catch {
      // A file another program holds open must not change the exit code of the tests.
    }
  }

  private async *blocks(manifest: Buffer): AsyncGenerator<Buffer> {
    const modified = Math.floor(Date.now() / 1000)
    yield tarHeader("manifest.json", manifest.length, modified)
    yield manifest
    yield padding(manifest.length)
    for (const [index, file] of this.files.entries()) {
      yield tarHeader(file.path, file.size, modified)
      yield* fs.createReadStream(this.sources[index]!) as AsyncIterable<Buffer>
      yield padding(file.size)
    }
    yield Buffer.alloc(BLOCK * 2)
  }
}

/** Throws when a bundle cannot be written at `target`, so that it is known before any test runs. */
export function checkBundleTarget(target: string): void {
  if (fs.statSync(target, { throwIfNoEntry: false })?.isDirectory() === true) throw new Error(`${target} is a folder`)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const partial = partialOf(target)
  fs.writeFileSync(partial, "")
  fs.rmSync(partial)
}

const sha256Of = (body: Buffer): string => createHash("sha256").update(body).digest("hex")

const partialOf = (target: string): string => `${target}.tmp`

const padding = (size: number): Buffer => Buffer.alloc((BLOCK - (size % BLOCK)) % BLOCK)

/** The POSIX ustar header of a regular file. */
function tarHeader(name: string, size: number, modified: number): Buffer {
  const header = Buffer.alloc(BLOCK)
  const octal = (value: number, length: number): string => `${value.toString(8).padStart(length - 1, "0")}\0`
  if (header.write(name, 0) > 100) throw new Error(`the name ${name} is too long for the archive`)
  header.write(octal(0o644, 8), 100)
  header.write(octal(0, 8), 108)
  header.write(octal(0, 8), 116)
  header.write(octal(size, 12), 124)
  header.write(octal(modified, 12), 136)
  // The checksum is taken with its own field as spaces.
  header.write(" ".repeat(8), 148)
  header.write("0", 156)
  header.write("ustar\0" + "00", 257)
  header.write(`${header.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, "0")}\0 `, 148)
  return header
}
