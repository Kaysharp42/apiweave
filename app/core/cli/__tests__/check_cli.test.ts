import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

const SCRIPT = fileURLToPath(new URL("../../../scripts/check-cli.mjs", import.meta.url))

describe("scripts/check-cli.mjs", () => {
  // The guard of the guard: a check that stays green whatever the CLI does protects no release.
  it("fails a CLI that always passes, naming every false pass", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-check-stub-"))
    const stub = path.join(dir, "always-passes.cjs")
    fs.writeFileSync(stub, "")

    const result = spawnSync(process.execPath, [SCRIPT, stub], { encoding: "utf8" })
    fs.rmSync(dir, { recursive: true, force: true })

    expect(result.status).toBe(1)
    // Stopping by a signal is not checked on Windows, which has none to send.
    const falsePasses = process.platform === "win32" ? 21 : 23
    expect(result.stdout.match(/FALSE PASS/g)).toHaveLength(falsePasses)
    expect(result.stdout).toContain(`${falsePasses + 1} wrong: passing workflow`)
  })
})
