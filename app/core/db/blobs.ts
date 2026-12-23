import { createHash } from "node:crypto"
import { deflateSync, inflateSync } from "node:zlib"
import type { Database } from "./sqlite-types"

/**
 * The codec of `run_blobs`, shared by `RunRepository` and the SQL functions
 * migration 037 converts old rows with, so the two cannot disagree.
 *
 * Level 1: it runs on the main process as nodes finish. On JSON, 1 MB takes
 * about 6 ms (ratio 3.5); level 6 takes 19 ms for a ratio of 4.7.
 */
export const hashText = (text: string): string => createHash("sha256").update(text).digest("hex")
export const compressText = (text: string): Buffer => deflateSync(text, { level: 1 })
export const decompressText = (blob: Buffer): string => inflateSync(blob).toString("utf8")

export function registerBlobFunctions(database: Database): void {
  database.function("blob_hash", { deterministic: true }, (text) => hashText(String(text)))
  database.function("blob_compress", { deterministic: true }, (text) => compressText(String(text)))
}
