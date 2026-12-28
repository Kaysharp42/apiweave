import { writeSync } from "node:fs"
import tls from "node:tls"

export const LOWEST_NODE = "Node.js 22.15 or newer (on the 23 line, 23.10 or newer)"

/**
 * `tls.getCACertificates` came with Node.js 22.15 and 23.10. Without it no CA of
 * one's own and not the system's store can be trusted. Those versions also have
 * Node-API 10, which better-sqlite3 is built for: an older Node.js loads it and
 * then dies with a segmentation fault at the first database.
 */
export const isSupportedNode = (): boolean => typeof tls.getCACertificates === "function"

/**
 * Ends the process on a Node.js on which a run would fail. An entry file calls
 * this from the first module it imports, before anything else.
 */
export function requireNodeVersion(name: string, needs: string): void {
  if (isSupportedNode()) return
  writeSync(2, `${name}: found Node.js ${process.versions.node}, but ${needs} needs ${LOWEST_NODE}.\n`)
  // A usage or set-up error: nothing ran.
  process.exit(2)
}
