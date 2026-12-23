import fs from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"

type Playwright = typeof import("playwright-core")

const requireFromHere = createRequire(__filename)

interface FirefoxPathParts {
  readonly folder: string
  readonly relative: readonly string[]
}

function firefoxPathParts(): FirefoxPathParts | undefined {
  const { firefox } = requireFromHere("playwright-core") as Playwright
  const parts = firefox.executablePath().split(/[\\/]+/)
  const index = parts.findIndex((part) => /^firefox-\d+$/.test(part))
  if (index < 0) return undefined
  return { folder: parts[index]!, relative: parts.slice(index) }
}

/** APIWeave's folder for the current Playwright Firefox revision, whether complete or partial. */
export function firefoxInstallFolder(browsersDir: string): string | undefined {
  const parts = firefoxPathParts()
  return parts === undefined ? undefined : path.join(browsersDir, parts.folder)
}

/**
 * The executable of the complete Playwright Firefox copy in APIWeave's own
 * browsers folder, or undefined when none is complete. Playwright's public
 * `executablePath()` supplies the platform's path inside `firefox-<revision>`
 * so the revision and platform naming stay Playwright's; only a folder with
 * Playwright's `INSTALLATION_COMPLETE` marker and the executable itself is
 * returned, so a damaged or cut-off copy is never launched.
 */
export function installedFirefox(browsersDir: string): string | undefined {
  const parts = firefoxPathParts()
  if (parts === undefined) return undefined
  const executable = path.join(browsersDir, ...parts.relative)
  if (!fs.existsSync(path.join(browsersDir, parts.folder, "INSTALLATION_COMPLETE"))) return undefined
  if (!fs.existsSync(executable)) return undefined
  return executable
}
