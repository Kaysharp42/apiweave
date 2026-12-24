import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import type { Browser } from "playwright-core"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import { browserTimeZone } from "@shared/browser/browser_locale"
import { BROWSER_SEARCH_TIMEOUT_MS, BROWSER_TEST_TIMEOUT_MS, findTestBrowser } from "../../__tests__/browser_test_channel"
import { contextOptions } from "../session"
import { launchChannel } from "../launch_channel"

const OLD_ZONES = [
  "Africa/Asmera",
  "America/Buenos_Aires",
  "America/Catamarca",
  "America/Coral_Harbour",
  "America/Cordoba",
  "America/Godthab",
  "America/Indianapolis",
  "America/Jujuy",
  "America/Louisville",
  "America/Mendoza",
  "Asia/Calcutta",
  "Asia/Katmandu",
  "Asia/Rangoon",
  "Asia/Saigon",
  "Atlantic/Faeroe",
  "Europe/Kiev",
  "Pacific/Enderbury",
  "Pacific/Ponape",
  "Pacific/Truk",
] as const

let channel: BrowserChannel | undefined
let browser: Browser | undefined

beforeAll(async () => {
  channel = await findTestBrowser()
  if (channel !== undefined) browser = await launchChannel(channel, { headless: true })
}, BROWSER_SEARCH_TIMEOUT_MS)

afterAll(async () => {
  await browser?.close()
})

beforeEach(({ skip }) => {
  if (channel === undefined) skip()
})

describe("time zone aliases", () => {
  it("opens a context for every old zone name mapped to its current name", { timeout: BROWSER_TEST_TIMEOUT_MS }, async () => {
    for (const old of OLD_ZONES) {
      const expected = browserTimeZone(old)
      expect(expected, old).toBeDefined()
      const opened = await browser!.newContext(contextOptions({ headless: true, page: { timezoneId: expected! } }))
      try {
        const page = await opened.newPage()
        const actual = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)
        expect([expected, old], old).toContain(actual)
      } finally {
        await opened.close()
      }
    }
  })
})
