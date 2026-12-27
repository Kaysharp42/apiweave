import { writeSync } from "node:fs"

/**
 * Ends the process on a Node.js on which a run would crash. better-sqlite3 is
 * built for Node-API 10: an older Node.js loads it and then dies with a
 * segmentation fault at the first database. An entry file calls this from the
 * first module it imports, before anything else.
 */
export function requireNodeVersion(name: string, needs: string): void {
  if (Number(process.versions["napi"]) >= 10) return
  writeSync(2, `${name}: found Node.js ${process.versions.node}, but ${needs} needs Node.js 22.14 or newer (on the 23 line, 23.6 or newer).\n`)
  // A usage or set-up error: nothing ran.
  process.exit(2)
}
