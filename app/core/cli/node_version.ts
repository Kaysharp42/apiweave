import { writeSync } from "node:fs"

// better-sqlite3 is built for Node-API 10. An older Node.js loads it and then dies with a segmentation
// fault at the first database, so `bin.ts` imports this before anything else.
if (Number(process.versions["napi"]) < 10) {
  writeSync(2, `apiweave: found Node.js ${process.versions.node}, but the APIWeave CLI needs Node.js 22.14 or newer (on the 23 line, 23.6 or newer).\n`)
  // A usage or set-up error: nothing ran.
  process.exit(2)
}
