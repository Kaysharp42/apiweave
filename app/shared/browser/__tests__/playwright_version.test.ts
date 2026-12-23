import fs from "node:fs"
import { describe, expect, it } from "vitest"
import { INSTALL_FIREFOX_COMMAND, PLAYWRIGHT_VERSION } from "../playwright_version"

describe("Playwright version", () => {
  it("pins the Firefox install command to the playwright-core dependency", () => {
    const manifest = JSON.parse(fs.readFileSync(new URL("../../../package.json", import.meta.url), "utf8")) as {
      readonly dependencies?: Readonly<Record<string, string>>
    }
    expect(manifest.dependencies?.["playwright-core"]).toBe(PLAYWRIGHT_VERSION)
    expect(INSTALL_FIREFOX_COMMAND).toBe(`npx playwright@${PLAYWRIGHT_VERSION} install firefox`)
  })
})
