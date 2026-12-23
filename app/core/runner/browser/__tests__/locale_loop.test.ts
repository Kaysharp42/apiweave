import fs from "node:fs"
import http from "node:http"
import type { AddressInfo } from "node:net"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import type { Browser } from "playwright-core"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import type { BrowserNodeData } from "@shared/types/BrowserNodeData"
import type { WorkflowBrowserSettings } from "@shared/types/WorkflowBrowserSettings"
import type { WorkflowNode } from "@shared/types/WorkflowNode"
import { EXIT_PASSED } from "../../../cli/cli"
import { initDatabase } from "../../../db"
import { RunRepository, WorkflowRepository, WorkspaceRepository } from "../../../repositories"
import { DynamicFunctions } from "../../dynamic_functions"
import { FixedClockProvider, SeededRandomProvider } from "../../harness/providers"
import { SafeHttp } from "../../safe_http"
import { RunScheduler } from "../../scheduler"
import { BROWSER_SEARCH_TIMEOUT_MS, BROWSER_TEST_TIMEOUT_MS, findTestBrowser } from "../../__tests__/browser_test_channel"
import { BrowserRecording } from "../recording"
import { perform, type BrowserStepContext } from "../step"
import { BrowserSession, contextOptions } from "../session"
import { launchChannel } from "../launch_channel"
import { startFixtureServer, type FixtureServer } from "./support/fixture_server"
import type { Fixture } from "./support/fixtures"
import { recordFixture, replayCli, serialize } from "./support/loop"

const FRENCH: WorkflowBrowserSettings = { locale: "fr-FR", timezoneId: "Europe/Paris" }
const ENGLISH: WorkflowBrowserSettings = { locale: "en-US", timezoneId: "UTC" }

const LOCALE_HTML = `<!doctype html><meta charset=utf-8><button onclick="document.getElementById('o').textContent=new Date(Date.UTC(2026,11,20,23,30)).toLocaleDateString()+' · '+new Intl.NumberFormat(undefined,{style:'currency',currency:'EUR'}).format(1234.5)">Facture</button><p id=o></p>`

type RecorderWindow = Window & { __pw_recorderSetMode(mode: string): void }

const ctx: BrowserStepContext = {
  resolve: (text) => text,
  assertHostAllowed: () => undefined,
  maskValue: () => undefined,
  mask: (text) => text,
  regexTest: async (pattern, text) => new RegExp(pattern).test(text),
  setVariable: () => undefined,
}

async function assertText(page: import("playwright-core").Page): Promise<void> {
  await page.evaluate((mode) => (window as unknown as RecorderWindow).__pw_recorderSetMode(mode), "assertingText")
  await page.waitForTimeout(150)
  await page.locator("#o").click()
  await page.waitForTimeout(250)
  await page.keyboard.press("Control+Enter")
  await page.waitForTimeout(250)
  await page.evaluate(() => (window as unknown as RecorderWindow).__pw_recorderSetMode("recording"))
}

const localeFixture: Fixture = {
  name: "locale",
  path: "/locale",
  steps: 2,
  html: () => LOCALE_HTML,
  drive: async (page) => {
    await page.getByRole("button").click()
    await assertText(page)
  },
  expected: [],
}

let channel: BrowserChannel | undefined
let server: FixtureServer
let steps: BrowserNodeData[] = []
let savedEnv: Record<string, string | undefined>

beforeAll(async () => {
  savedEnv = { TZ: process.env["TZ"], LANGUAGE: process.env["LANGUAGE"], LANG: process.env["LANG"], LC_ALL: process.env["LC_ALL"] }
  process.env["TZ"] = "UTC"
  process.env["LANGUAGE"] = "en"
  process.env["LANG"] = "en_US.UTF-8"
  process.env["LC_ALL"] = "en_US.UTF-8"
  server = await startFixtureServer()
  channel = await findTestBrowser()
  if (channel !== undefined) steps = [...(await recordFixture(channel, server, localeFixture, FRENCH)).configs]
}, BROWSER_SEARCH_TIMEOUT_MS + BROWSER_TEST_TIMEOUT_MS)

afterAll(async () => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  await server.close()
})

beforeEach(({ skip }) => {
  if (channel === undefined) skip()
  server.reset()
})

async function replaySteps(
  settings: WorkflowBrowserSettings,
): Promise<{ ok: boolean; compared?: { expected?: string; actual?: string } }> {
  const browser: Browser = await launchChannel(channel!, { headless: true })
  try {
    const context = await browser.newContext(contextOptions({ headless: true, page: settings }))
    const page = await context.newPage()
    await page.goto(`${server.base}/locale`)
    for (const step of steps) {
      if (step.action === "navigate") continue
      try {
        await perform(page, step, ctx, 2500)
      } catch (error) {
        return { ok: false, compared: (error as { compared?: { expected?: string; actual?: string } }).compared }
      }
    }
    return { ok: true }
  } finally {
    await browser.close()
  }
}

describe("locale loop", () => {
  it("passes with the recorded language and zone under an English UTC machine, and fails without them", { timeout: BROWSER_TEST_TIMEOUT_MS }, async () => {
    expect(steps.map((step) => step.action)).toEqual(expect.arrayContaining(["click", "expect-text"]))

    expect(await replaySteps(FRENCH)).toEqual({ ok: true })

    const failed = await replaySteps(ENGLISH)
    expect(failed.ok).toBe(false)
    expect(failed.compared?.expected).toContain("21/12/2026")
    expect(failed.compared?.actual).toContain("12/20/2026")
  })

  it("carries the language and time zone through export and import in apiweave run", { timeout: BROWSER_TEST_TIMEOUT_MS }, async () => {
    const workflow = serialize(steps, FRENCH)
    try {
      const result = await replayCli(workflow.file, channel!)
      expect(result.code, result.stdout).toBe(EXIT_PASSED)
    } finally {
      fs.rmSync(workflow.dir, { recursive: true, force: true })
    }
  })

  it("refuses a language the browser lacks before the first navigation, and accepts one it spells differently", { timeout: BROWSER_TEST_TIMEOUT_MS }, async () => {
    const requested = "eu"
    let hits = 0
    const probe = http.createServer((_request, response) => {
      hits += 1
      response.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>Probe</title><p>ok</p>")
    })
    await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve))
    const probeBase = `http://127.0.0.1:${(probe.address() as AddressInfo).port}`
    const session = new BrowserSession({ channel: channel!, headless: true, page: { locale: requested } })
    const recordingOptions = {
      values: { env: {}, secrets: {} },
      takenSecretNames: new Set<string>(),
      newStepId: () => "browser-probe-1",
      listener: { step: () => undefined, warning: () => undefined, ended: () => undefined },
    }
    try {
      await expect(session.run(async () => "reached")).rejects.toThrow(
        'the language "eu" is not supported by this browser. Choose another under "Browser for this workflow", or use another browser.',
      )
      await expect(BrowserRecording.start({
        launch: { channel: channel!, headless: true, page: { locale: requested } },
        startUrl: `${probeBase}/`,
        ...recordingOptions,
      })).rejects.toThrow(/the language "eu" is not supported by this browser/)
      expect(hits).toBe(0)
    } finally {
      await session.close()
      probe.closeAllConnections()
      await new Promise<void>((resolve) => probe.close(() => resolve()))
    }

    // Chrome-family browsers list Kazakh as supported but have no month names for it; Firefox has them.
    const kazakh = new BrowserSession({ channel: channel!, headless: true, page: { locale: "kk" } })
    try {
      const opened = kazakh.run(async () => "reached")
      if (channel === "firefox") expect(await opened).toBe("reached")
      else await expect(opened).rejects.toThrow(/the language "kk" is not supported by this browser/)
    } finally {
      await kazakh.close()
    }

    const chinese = new BrowserSession({ channel: channel!, headless: true, page: { locale: "zh-TW", timezoneId: "Asia/Taipei" } })
    try {
      const used = await chinese.run(async ({ page }) => page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().locale))
      expect(new Intl.Locale(used).language).toBe("zh")
    } finally {
      await chinese.close()
    }
  })

  it("uses a middle workflow's settings for a run", { timeout: BROWSER_TEST_TIMEOUT_MS }, async () => {
    server.serve("/date", () => `<!doctype html><meta charset="utf-8"><p id="d"></p><script>document.getElementById("d").textContent = new Date(Date.UTC(2026, 11, 20, 23, 30)).toLocaleDateString()</script>`)
    const db = initDatabase({ databasePath: ":memory:" })
    try {
      const workflows = new WorkflowRepository(db.kvStore)
      const runs = new RunRepository(db.kvStore)
      const workspaceId = new WorkspaceRepository(db.kvStore).create({ name: "Local", slug: "local" }).workspaceId
      const clock = new FixedClockProvider("2026-01-02T03:04:05.000Z")
      const rng = new SeededRandomProvider("0xDEADBEEF")
      const scheduler = new RunScheduler({
        runs,
        workflows,
        http: new SafeHttp(),
        functions: new DynamicFunctions(clock, rng),
        clock,
        rng,
        browser: () => ({ channel: channel!, headless: true }),
      })
      const node = (nodeId: string, type: string, config?: Record<string, unknown>): WorkflowNode =>
        ({ nodeId, type, position: { x: 0, y: 0 }, ...(config ? { config } : {}) }) as WorkflowNode
      const chain = (...inner: WorkflowNode[]) => {
        const graph = [node("start", "start"), ...inner, node("end", "end")]
        return { nodes: graph, edges: graph.slice(1).map((next, index) => ({ edgeId: `e${index}`, source: graph[index]!.nodeId, target: next.nodeId })) }
      }
      const login = workflows.create({
        workspaceId,
        name: "Login",
        ...chain(
          node("open", "browser", { action: "navigate", url: `${server.base}/date` }),
          node("check", "browser", { action: "expect-text", locator: { kind: "css", value: "#d" }, text: "21/12/2026", match: "equals", timeoutMs: 2000 }),
        ),
      })
      const middle = workflows.create({
        workspaceId,
        name: "Middle",
        ...chain(node("call-login", "workflow", { targetWorkflowId: login.workflowId })),
        browser: FRENCH,
      })
      const root = workflows.create({
        workspaceId,
        name: "Root",
        ...chain(node("call-middle", "workflow", { targetWorkflowId: middle.workflowId })),
      })

      const runId = scheduler.enqueue({ workspaceId, workflowId: root.workflowId })
      await scheduler.whenFinished(runId)
      const stored = runs.getById(runId)!
      expect(stored.status, JSON.stringify(stored.results.map((result) => [result.nodeId, result.error]))).toBe("completed")
    } finally {
      db.close()
    }
  })
})
