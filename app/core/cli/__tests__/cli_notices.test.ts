import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { describe, expect, it } from "vitest"

const SCRIPT = pathToFileURL(path.join(__dirname, "..", "..", "..", "scripts", "cli-notices.mjs")).href

describe("scripts/cli-notices.mjs", () => {
  it("stops the build for a bundled package whose licence text is nowhere", async () => {
    const { cliNotices } = await import(SCRIPT)
    const app = fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-notices-"))
    const own = path.join(app, "own")
    fs.mkdirSync(path.join(app, "node_modules", "bare"), { recursive: true })
    fs.mkdirSync(own)
    fs.writeFileSync(path.join(app, "node_modules", "bare", "package.json"), '{ "name": "bare", "version": "1.0.0", "license": "MIT" }')
    const metafiles = [{ outputs: { "cli.cjs": { inputs: { "node_modules/bare/index.js": { bytesInOutput: 1 } } } } }]

    expect(() => cliNotices(app, metafiles, own)).toThrow("bare 1.0.0 is bundled into the CLI and has no licence file")
    fs.writeFileSync(path.join(own, "bare.txt"), "Copyright (c) the authors of bare\n")
    expect(cliNotices(app, metafiles, own)).toBe("bare 1.0.0 (MIT)\n\nCopyright (c) the authors of bare")

    fs.rmSync(app, { recursive: true, force: true })
  })
})
