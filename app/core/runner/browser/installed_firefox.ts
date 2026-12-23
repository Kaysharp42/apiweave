import fs from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"

type Playwright = typeof import("playwright-core")

const requireFromHere = createRequire(__filename)

/**
 * The executable of the complete Playwright Firefox copy in APIWeave's own
 * browsers folder, or undefined when none is complete. Playwright's public
 * `executablePath()` supplies the platform's path inside `firefox-<revision>`
 * so the revision and platform naming stay Playwright's; only a folder with
 * Playwright's `INSTALLATION_COMPLETE` marker is ever returned, so a download
 * cut off or killed part-way is never launched.
 */
export function installedFirefox(browsersDir: string): string | undefined {
  const { firefox } = requireFromHere("playwright-core") as Playwright
  const parts = firefox.executablePath().split(/[\\/]+/)
  const index = parts.findIndex((part) => /^firefox-\d+$/.test(part))
  if (index < 0) return undefined
  const folder = parts[index]!
  if (!fs.existsSync(path.join(browsersDir, folder, "INSTALLATION_COMPLETE"))) return undefined
  return path.join(browsersDir, ...parts.slice(index))
}
