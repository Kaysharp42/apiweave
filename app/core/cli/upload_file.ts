import { createHash } from "node:crypto"
import fs from "node:fs"
import { createGunzip } from "node:zlib"
import { z } from "zod"

const BLOCK = 512
const MAX_MANIFEST_BYTES = 64 * 1024 * 1024

const Stated = z.string().nullish()

/**
 * What `upload` needs of a manifest. Looser than the writer's schema: whether
 * the server reads this version and kind is for the server to say.
 */
const ManifestSchema = z.object({
  format: z.literal("apiweave-run-bundle"),
  version: z.number().int().positive(),
  bundleId: z.string().min(1).max(64),
  /** Sent as they are. */
  pipeline: z.record(z.string(), z.unknown()),
  context: z.looseObject({
    ci: z.looseObject({ system: z.string(), runId: Stated, jobId: Stated, runner: Stated }).nullish(),
  }),
})

export type UploadManifest = z.infer<typeof ManifestSchema>

/** The manifest of the bundle at `file`: its first entry, so nothing after it is unpacked. */
export async function readManifest(file: string): Promise<UploadManifest> {
  return ManifestSchema.parse(JSON.parse((await firstEntry(file, "manifest.json")).toString("utf8")))
}

async function firstEntry(file: string, name: string): Promise<Buffer> {
  const source = fs.createReadStream(file)
  const unzipped = createGunzip()
  source.on("error", (error) => unzipped.destroy(error))
  source.pipe(unzipped)
  const chunks: Buffer[] = []
  let length = 0
  let end = BLOCK
  let size: number | undefined
  try {
    for await (const chunk of unzipped as AsyncIterable<Buffer>) {
      chunks.push(chunk)
      length += chunk.length
      if (size === undefined && length >= BLOCK) {
        size = entrySize(Buffer.concat(chunks), name)
        end = BLOCK + size
      }
      if (size !== undefined && length >= end) return Buffer.concat(chunks).subarray(BLOCK, end)
    }
    throw new Error("the file ends too early")
  } finally {
    source.destroy()
    unzipped.destroy()
  }
}

function entrySize(header: Buffer, name: string): number {
  const field = (from: number, length: number): string => header.toString("latin1", from, from + length).replace(/\0.*$/s, "")
  const size = Number.parseInt(field(124, 12), 8)
  if (field(0, 100) !== name || !(size <= MAX_MANIFEST_BYTES)) throw new Error(`it does not start with ${name}`)
  return size
}

/** SHA-256 and length of a file, or of the bytes `start` to `end` of it, read as a stream. */
export async function digestFile(file: string, signal: AbortSignal, range: { readonly start?: number; readonly end?: number } = {}): Promise<{ readonly sha256: Buffer; readonly size: number }> {
  const hash = createHash("sha256")
  let size = 0
  for await (const chunk of fs.createReadStream(file, { ...range, signal }) as AsyncIterable<Buffer>) {
    hash.update(chunk)
    size += chunk.length
  }
  return { sha256: hash.digest(), size }
}
