import fs from "node:fs"
import { createRequire } from "node:module"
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

  it("still exposes the internal installer entry points the install host calls", () => {
    const require = createRequire(__filename)
    const core = require("playwright-core/lib/coreBundle") as {
      readonly registry?: {
        readonly installBrowsersForNpmInstall?: unknown
        readonly registry?: { readonly findExecutable?: (name: string) => { readonly installType?: string } | undefined }
      }
    }
    expect(typeof core.registry?.installBrowsersForNpmInstall).toBe("function")
    expect(core.registry?.registry?.findExecutable?.("firefox")?.installType).toBe("download-by-default")
    const { firefox } = require("playwright-core") as typeof import("playwright-core")
    expect(firefox.executablePath()).toMatch(/[\\/]firefox-\d+[\\/]/)
  })
})
