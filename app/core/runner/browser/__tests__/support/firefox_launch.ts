import { chromium, firefox } from "playwright-core"
import { vi } from "vitest"

/** Test-only until M4: every browser the product launches is Playwright's Firefox, until the returned function runs. */
export function launchFirefoxInstead(): () => void {
  const spy = vi.spyOn(chromium, "launch").mockImplementation((options) => firefox.launch({ headless: options?.headless ?? true }))
  return () => spy.mockRestore()
}
