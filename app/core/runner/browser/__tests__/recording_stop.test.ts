import fs from "node:fs"
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { isDeepStrictEqual } from "node:util"
import { firefox, type Browser, type BrowserServer, type Page } from "playwright-core"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import type { BrowserNodeData } from "@shared/types/BrowserNodeData"
import type { RecordedBrowserStep } from "@shared/types/RecordedBrowserStep"
import { BROWSER_SEARCH_TIMEOUT_MS, BROWSER_TEST_TIMEOUT_MS, findTestBrowser } from "../../__tests__/browser_test_channel"
import { launchChannel } from "../launch_channel"
import { classifyRecorderAction } from "../recorder_adapter"
import { RecordingConverter } from "../recorded"
import { BrowserRecording, pageCloseUnflushed, type RecordingListener, type RecordingOptions } from "../recording"
import { PAGE_VIEWPORT } from "../session"
import { replayCli, serialize } from "./support/loop"
import { waitForRecordingMode } from "./support/recording_mode"

const MARKER = "M0PWLEAK73xzq"
const WAIT_MS = 5_000
type Engine = "chromium" | "firefox"
const DELIVERY_WARNING =
  "The recording ended before APIWeave could confirm every action was captured, so a Needs review step marks the end. Compare the steps with what you did, then delete it or re-record from it."
const B1_VITEST_TRIALS = 1
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

const FORM_PAGE = `<!doctype html><meta charset="utf-8"><title>Stop</title>
<button id="action" type="button">Action</button>
<button id="other" type="button">Other</button>
<label for="note">Note</label><input id="note" type="text">
<label for="a">A</label><input id="a" type="text">
<label for="b">B</label><input id="b" type="text">
<label for="c">C</label><input id="c" type="text">
<label for="file">File</label><input id="file" type="file">`
const SECOND_PAGE = `<!doctype html><meta charset="utf-8"><title>Second</title><h1>Second</h1>`
const NAVIGATE_PAGE = `<!doctype html><meta charset="utf-8"><title>Navigate</title>
<button id="go" type="button" onclick="location.href='/second'">Go</button>`

/** Posts itself on every choice, and its clock keeps it from ever settling. */
const TICKING_PAGE = `<!doctype html><meta charset="utf-8"><title>Ticking</title><b id="clock"></b>
<form method="post"><select name="size" aria-label="Size" onchange="this.form.submit()"><option></option><option>L</option></select></form>
<label for="note">Note</label><input id="note" type="text"><button type="button">Done</button>
<script>setInterval(() => { clock.textContent = Date.now() }, 60)</script>`

const PAGES: Readonly<Record<string, string>> = {
  "/ticking": TICKING_PAGE,
  "/form": FORM_PAGE,
  "/second": SECOND_PAGE,
  "/navigate": NAVIGATE_PAGE,
}

let channel: BrowserChannel | undefined
let engine: Engine = "chromium"
let server: Server
let base: string

beforeAll(async () => {
  server = createServer((request, response) => {
    const path = (request.url ?? "/").split("?")[0] ?? "/"
    const page = PAGES[path]
    if (page === undefined) response.writeHead(404).end()
    else response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page)
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  channel = await findTestBrowser()
  engine = channel === "firefox" ? "firefox" : "chromium"
}, BROWSER_SEARCH_TIMEOUT_MS)

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

interface OpenHooks {
  readonly step?: (step: RecordedBrowserStep) => void
  readonly warning?: (warning: string) => void
  readonly ended?: () => void
  readonly throttleMs?: number
  readonly drainBudgetMs?: number
  readonly flushBudgetMs?: number
  readonly firefoxServer?: boolean
  readonly secrets?: Readonly<Record<string, string>>
}

interface Capture {
  readonly recording: BrowserRecording
  readonly page: Page
  readonly browser: Browser
  readonly firefoxServer?: BrowserServer
  readonly steps: RecordedBrowserStep[]
  readonly warnings: string[]
  readonly events: string[]
  readonly endedCount: () => number
  readonly cleanup: () => Promise<void>
}

interface CaptureBuffers {
  readonly steps: RecordedBrowserStep[]
  readonly warnings: string[]
  readonly events: string[]
  ended: number
}

function captureListener(hooks: OpenHooks, buffers: CaptureBuffers): RecordingListener {
  return {
    step: (step) => {
      hooks.step?.(step)
      buffers.steps.push(step)
      buffers.events.push("step")
    },
    warning: (warning) => {
      hooks.warning?.(warning)
      buffers.warnings.push(warning)
      buffers.events.push("warning")
    },
    ended: () => {
      buffers.ended += 1
      hooks.ended?.()
      buffers.events.push("ended")
    },
  }
}

function recordingOptions(hooks: OpenHooks, listener: RecordingListener, nextStepId: () => string): RecordingOptions {
  return {
    values: { env: {}, secrets: hooks.secrets ?? {} },
    takenSecretNames: new Set<string>(),
    newStepId: nextStepId,
    listener,
    throttleMs: hooks.throttleMs ?? 20,
    ...(hooks.drainBudgetMs === undefined ? {} : { drainBudgetMs: hooks.drainBudgetMs }),
    ...(hooks.flushBudgetMs === undefined ? {} : { flushBudgetMs: hooks.flushBudgetMs }),
  }
}

async function openStartedRecording(path: string, options: RecordingOptions): Promise<{ recording: BrowserRecording; page: Page; browser: Browser }> {
  if (channel === undefined) throw new Error("A browser is required")
  const recording = await BrowserRecording.start({
    launch: { headless: true, channel },
    startUrl: `${base}${path}`,
    ...options,
  })
  const page = recording.page
  if (page === null) throw new Error("BrowserRecording started without a page")
  const browser = page.context().browser()
  if (browser === null) throw new Error("Recording page has no browser")
  return { recording, page, browser }
}

async function launchFirefox(useServer: boolean): Promise<{ browser: Browser; firefoxServer?: BrowserServer }> {
  if (!useServer) {
    if (channel === undefined) throw new Error("A browser is required")
    return { browser: await launchChannel(channel, { headless: true }) }
  }
  const firefoxServer = await firefox.launchServer({ headless: true })
  return { browser: await firefox.connect(firefoxServer.wsEndpoint()), firefoxServer }
}

async function openFirefoxRecording(
  path: string,
  options: RecordingOptions,
  useServer: boolean,
): Promise<{ recording: BrowserRecording; page: Page; browser: Browser; firefoxServer?: BrowserServer }> {
  const { browser, firefoxServer } = await launchFirefox(useServer)
  try {
    const context = await browser.newContext({ viewport: PAGE_VIEWPORT })
    const page = await context.newPage()
    await page.goto(`${base}${path}`, { waitUntil: "load" })
    const recording = await BrowserRecording.attach(page, options)
    return { recording, page, browser, ...(firefoxServer === undefined ? {} : { firefoxServer }) }
  } catch (error) {
    await browser.close().catch(() => undefined)
    if (firefoxServer !== undefined) await firefoxServer.kill().catch(() => undefined)
    throw error
  }
}

/** Open one recording through an explicit context, as production does. */
async function openRecording(path: string, hooks: OpenHooks = {}, start = engine === "chromium"): Promise<Capture> {
  const buffers: CaptureBuffers = { steps: [], warnings: [], events: [], ended: 0 }
  let next = 0
  const options = recordingOptions(hooks, captureListener(hooks, buffers), () => `stop-${engine}-${++next}`)
  const opened = start
    ? await openStartedRecording(path, options)
    : await openFirefoxRecording(path, options, hooks.firefoxServer === true)
  const { recording, page, browser } = opened
  const firefoxServer = "firefoxServer" in opened ? opened.firefoxServer : undefined
  const cleanup = async (): Promise<void> => {
    await Promise.race([recording.stop().catch(() => undefined), wait(4_000)])
    if (firefoxServer !== undefined) await firefoxServer.kill().catch(() => undefined)
    await browser.close().catch(() => undefined)
  }
  return {
    recording,
    page,
    browser,
    ...(firefoxServer === undefined ? {} : { firefoxServer }),
    steps: buffers.steps,
    warnings: buffers.warnings,
    events: buffers.events,
    endedCount: () => buffers.ended,
    cleanup,
  }
}

function configsFromSteps(steps: readonly RecordedBrowserStep[]): BrowserNodeData[] {
  const byId = new Map<string, BrowserNodeData>()
  for (const step of steps) byId.set(step.stepId, step.config)
  return [...byId.values()]
}

function configs(capture: Capture): BrowserNodeData[] {
  return configsFromSteps(capture.steps)
}

function deliveryGaps(capture: Capture): BrowserNodeData[] {
  return configs(capture).filter((config) => config.action === "needs-review" && config.reason === "delivery-unproven")
}

function gapStep(config: BrowserNodeData | undefined): boolean {
  return config?.action === "needs-review" && config.reason === "delivery-unproven"
}

type ClickOutcome = "click" | "loss"
type OracleOutcome = ClickOutcome | "navigate"
type OracleExpectation =
  | { readonly kind: "click"; readonly clickCount: 1 | 2 }
  | { readonly kind: "navigate" }

interface OracleObservation {
  readonly steps: readonly RecordedBrowserStep[]
  readonly warnings: readonly string[]
  readonly events: readonly string[]
  readonly endedCount: number
}

interface ClickSnapshot {
  readonly steps: number
  readonly warnings: number
  readonly events: number
  readonly ended: number
}

function receivedSteps(steps: readonly RecordedBrowserStep[]): string {
  const described = steps.map((step) => `id=${step.stepId} action=${step.config.action}`)
  return `received steps [${described.join(", ")}]`
}

function oracleReject(reason: string, steps: readonly RecordedBrowserStep[]): never {
  throw new Error(`click oracle: ${reason}; ${receivedSteps(steps)}`)
}

const KNOWN_LISTENER_EVENTS: ReadonlySet<string> = new Set(["step", "warning", "ended"])

function isExpectedNavigate(config: BrowserNodeData): boolean {
  return isDeepStrictEqual(config, { action: "navigate", url: `${base}/form` })
}

function expectedClickConfig(clickCount: 1 | 2): BrowserNodeData {
  return clickCount === 2
    ? { action: "click", locator: { kind: "role", role: "button", name: "Action", exact: true }, clickCount: 2 }
    : { action: "click", locator: { kind: "role", role: "button", name: "Action", exact: true } }
}

function isExactActionClick(config: BrowserNodeData, clickCount: 1 | 2): boolean {
  return isDeepStrictEqual(config, expectedClickConfig(clickCount))
}

function expectedDeliveredConfig(expected: OracleExpectation): BrowserNodeData {
  return expected.kind === "navigate"
    ? { action: "navigate", url: `${base}/second` }
    : expectedClickConfig(expected.clickCount)
}

function isExpectedDelivered(config: BrowserNodeData, expected: OracleExpectation): boolean {
  return isDeepStrictEqual(config, expectedDeliveredConfig(expected))
}

function isLocatorFreeDeliveryGap(config: BrowserNodeData): boolean {
  return isDeepStrictEqual(config, { action: "needs-review", reason: "delivery-unproven" })
}

function countEvents(events: readonly string[], kind: string): number {
  return events.filter((event) => event === kind).length
}

interface SuffixJudgement {
  readonly outcome: OracleOutcome
  readonly prefixSteps: number
}

function rejectUnexpectedSuffix(
  rawSuffix: BrowserNodeData,
  logicalSuffix: BrowserNodeData,
  steps: readonly RecordedBrowserStep[],
): never {
  if (rawSuffix.action === "click" || logicalSuffix.action === "click") oracleReject("wrong click step", steps)
  if (rawSuffix.action === "navigate" || logicalSuffix.action === "navigate") oracleReject("wrong navigate step", steps)
  if (logicalSuffix.action === "needs-review") oracleReject("unexpected gap step", steps)
  oracleReject("unexpected suffix step", steps)
}

function prefixStepsFor(engine: Engine): number {
  return engine === "chromium" ? 1 : 0
}

function validateRawSteps(steps: readonly RecordedBrowserStep[], prefixSteps: number): void {
  if (steps.length !== prefixSteps + 1) oracleReject("wrong raw step count", steps)
  if (new Set(steps.map((step) => step.stepId)).size !== steps.length) oracleReject("duplicate raw step id", steps)
}

function hasExpectedPrefix(prefixSteps: number, steps: readonly RecordedBrowserStep[], logical: readonly BrowserNodeData[]): boolean {
  if (prefixSteps === 0) return true
  return isExpectedNavigate(steps[0]!.config) && isExpectedNavigate(logical[0]!)
}

function validateLogicalSteps(steps: readonly RecordedBrowserStep[], prefixSteps: number): BrowserNodeData[] {
  const logical = configsFromSteps(steps)
  if (logical.length !== prefixSteps + 1) oracleReject("wrong logical step count", steps)
  if (!hasExpectedPrefix(prefixSteps, steps, logical)) oracleReject("unexpected startup navigate", steps)
  return logical
}

function judgeSuffixConfig(
  prefixSteps: number,
  expected: OracleExpectation,
  rawSuffix: BrowserNodeData,
  logicalSuffix: BrowserNodeData,
  steps: readonly RecordedBrowserStep[],
): SuffixJudgement {
  if (isExpectedDelivered(rawSuffix, expected) && isExpectedDelivered(logicalSuffix, expected)) {
    return { outcome: expected.kind, prefixSteps }
  }
  if (isLocatorFreeDeliveryGap(rawSuffix) && isLocatorFreeDeliveryGap(logicalSuffix)) {
    return { outcome: "loss", prefixSteps }
  }
  rejectUnexpectedSuffix(rawSuffix, logicalSuffix, steps)
}

/** Judge the raw and logical prefix/suffix step shape for one outcome trial. */
function judgeSuffix(engine: Engine, expected: OracleExpectation, steps: readonly RecordedBrowserStep[]): SuffixJudgement {
  const prefixSteps = prefixStepsFor(engine)
  validateRawSteps(steps, prefixSteps)
  const logical = validateLogicalSteps(steps, prefixSteps)
  return judgeSuffixConfig(prefixSteps, expected, steps[prefixSteps]!.config, logical[prefixSteps]!, steps)
}

/** Judge the raw listener warning/event counts and ending for the already-judged suffix. */
function judgeEvents(prefixSteps: number, outcome: OracleOutcome, observation: OracleObservation): void {
  if (observation.endedCount !== 1) oracleReject("wrong ended count", observation.steps)
  if (observation.events.at(-1) !== "ended") oracleReject("ended is not last", observation.steps)
  if (countEvents(observation.events, "ended") !== 1) oracleReject("wrong end event count", observation.steps)
  if (observation.events.some((event) => !KNOWN_LISTENER_EVENTS.has(event))) {
    oracleReject("unknown listener event", observation.steps)
  }
  if (countEvents(observation.events, "step") !== prefixSteps + 1) {
    oracleReject("wrong step event count", observation.steps)
  }
  if (outcome === "loss") judgeLossEvents(prefixSteps, observation)
  else judgeDeliveredEvents(prefixSteps, outcome, observation)
}

function judgeDeliveredEvents(
  prefixSteps: number,
  outcome: Exclude<OracleOutcome, "loss">,
  observation: OracleObservation,
): void {
  const subject = outcome === "click" ? "click" : "navigate"
  if (observation.warnings.length !== 0) oracleReject(`warning emitted for ${subject}`, observation.steps)
  if (countEvents(observation.events, "warning") !== 0) oracleReject(`warning event for ${subject}`, observation.steps)
  if (observation.events.length !== prefixSteps + 2) {
    oracleReject(`wrong event count for ${subject}`, observation.steps)
  }
}

function judgeLossEvents(prefixSteps: number, observation: OracleObservation): void {
  if (observation.warnings.length !== 1 || observation.warnings[0] !== DELIVERY_WARNING) {
    oracleReject("wrong delivery warning", observation.steps)
  }
  if (countEvents(observation.events, "warning") !== 1) oracleReject("wrong warning event count", observation.steps)
  if (observation.events.length !== prefixSteps + 3) {
    oracleReject("wrong event count for loss", observation.steps)
  }
}

/**
 * On a slow machine the recorder can deliver a double click's first click and
 * lose the rest to the close. With the gap after it that is a marked loss, so
 * the delivered half is set aside and the rest judged as any other loss.
 */
function withoutDeliveredHalf(engine: Engine, expected: OracleExpectation, observation: OracleObservation): OracleObservation {
  const first = prefixStepsFor(engine)
  const [half, gap] = observation.steps.slice(first)
  const isMarkedHalf =
    expected.kind === "click" && expected.clickCount === 2 && observation.steps.length === first + 2 &&
    isExactActionClick(half!.config, 1) && isLocatorFreeDeliveryGap(gap!.config)
  if (!isMarkedHalf || observation.events[first] !== "step") return observation
  const others = <T>(items: readonly T[]): T[] => items.filter((_item, index) => index !== first)
  return { ...observation, steps: others(observation.steps), events: others(observation.events) }
}

/** Judge the complete raw and logical delivered-or-delivery-loss shape for one trial. */
function judgeOracle(engine: Engine, expected: OracleExpectation, received: OracleObservation): OracleOutcome {
  const observation = withoutDeliveredHalf(engine, expected, received)
  const suffix = judgeSuffix(engine, expected, observation.steps)
  judgeEvents(suffix.prefixSteps, suffix.outcome, observation)
  return suffix.outcome
}

function judgeClickOracle(engine: Engine, expectedClickCount: 1 | 2, observation: OracleObservation): ClickOutcome {
  const outcome = judgeOracle(engine, { kind: "click", clickCount: expectedClickCount }, observation)
  if (outcome === "navigate") oracleReject("unexpected suffix step", observation.steps)
  return outcome
}

function clickSnapshot(capture: Capture): ClickSnapshot {
  return {
    steps: capture.steps.length,
    warnings: capture.warnings.length,
    events: capture.events.length,
    ended: capture.endedCount(),
  }
}

/** Require the exact oracle shape and no delivery after an idempotent Stop. */
async function expectOracle(capture: Capture, engine: Engine, expected: OracleExpectation): Promise<OracleOutcome> {
  const outcome = judgeOracle(engine, expected, {
    steps: capture.steps,
    warnings: capture.warnings,
    events: capture.events,
    endedCount: capture.endedCount(),
  })
  const before = clickSnapshot(capture)
  await capture.recording.stop()
  const after = clickSnapshot(capture)
  if (
    after.steps !== before.steps ||
    after.warnings !== before.warnings ||
    after.events !== before.events ||
    after.ended !== 1
  ) {
    oracleReject("delivery after idempotent stop", capture.steps)
  }
  if (capture.events.at(-1) !== "ended" || capture.endedCount() !== 1) {
    oracleReject("ended state after idempotent stop", capture.steps)
  }
  return outcome
}

async function expectClickOracle(capture: Capture, engine: Engine, expectedClickCount: 1 | 2): Promise<ClickOutcome> {
  const outcome = await expectOracle(capture, engine, { kind: "click", clickCount: expectedClickCount })
  if (outcome === "navigate") oracleReject("unexpected suffix step", capture.steps)
  return outcome
}

interface RecorderActionSink {
  actionAdded?: (page: Page, action: unknown, code?: string) => void
  actionUpdated?: (page: Page, action: unknown, code?: string) => void
  signalAdded?: (page: Page, signal: unknown, code?: string) => void
}

interface RecorderSinkContext {
  _onRecorderEventSink?: RecorderActionSink
}

interface ClickInterception {
  readonly installed: boolean
  readonly restore: () => void
}

function isClassifiedClick(raw: unknown): boolean {
  try {
    const classified = classifyRecorderAction(raw)
    return (classified.kind === "action" || classified.kind === "unsupported") && classified.action.name === "click"
  } catch {
    return false
  }
}

function isClassifiedSecondNavigation(raw: unknown): boolean {
  try {
    const classified = classifyRecorderAction(raw)
    return (
      classified.kind === "action" &&
      classified.action.name === "navigate" &&
      classified.action.url === `${base}/second`
    )
  } catch {
    return false
  }
}

/** Test-only interception of Playwright's recorder sink: withhold selected classified actions, forward all else. */
function interceptClassifiedActions(capture: Capture, shouldWithhold: (raw: unknown) => boolean): ClickInterception {
  const context = capture.page.context() as unknown as RecorderSinkContext
  const sink = context._onRecorderEventSink
  if (sink === undefined || typeof sink.actionAdded !== "function" || typeof sink.actionUpdated !== "function") {
    throw new Error("recorder action interception failed: action sink missing")
  }
  const originalAdded = sink.actionAdded
  const originalUpdated = sink.actionUpdated
  const wrap =
    (forward: (page: Page, action: unknown, code?: string) => void) =>
    (page: Page, action: unknown, code?: string): void => {
      if (shouldWithhold(action)) return
      forward(page, action, code)
    }
  const wrappedAdded = wrap(originalAdded)
  const wrappedUpdated = wrap(originalUpdated)
  sink.actionAdded = wrappedAdded
  sink.actionUpdated = wrappedUpdated
  const installed = sink.actionAdded === wrappedAdded && sink.actionUpdated === wrappedUpdated
  if (!installed) throw new Error("recorder action interception failed: not installed")
  let restored = false
  return {
    installed,
    restore: () => {
      if (restored) return
      restored = true
      if (sink.actionAdded === wrappedAdded) sink.actionAdded = originalAdded
      if (sink.actionUpdated === wrappedUpdated) sink.actionUpdated = originalUpdated
    },
  }
}

function interceptClassifiedClicks(capture: Capture): ClickInterception {
  return interceptClassifiedActions(capture, isClassifiedClick)
}

function interceptClassifiedSecondNavigations(capture: Capture): ClickInterception {
  return interceptClassifiedActions(capture, isClassifiedSecondNavigation)
}

async function waitReady(page: Page): Promise<void> {
  await waitForRecordingMode(page, WAIT_MS)
}

/** Chromium starts recording before its initial navigation; wait for that navigate step before risky input. */
async function awaitInitialNavigation(engine: Engine, capture: Capture): Promise<void> {
  if (engine !== "chromium") return
  await expect
    .poll(
      () => {
        const first = configs(capture).at(0)
        if (first?.action !== "navigate") return undefined
        return first.url
      },
      { timeout: WAIT_MS },
    )
    .toBe(`${base}/form`)
}

function assertRecordingActiveWhileOpen(capture: Capture): void {
  if (capture.endedCount() !== 0 || capture.events.includes("ended")) {
    throw new Error("B1b close: recording ended while the page was still open")
  }
  if (deliveryGaps(capture).length !== 0 || capture.steps.some((step) => gapStep(step.config))) {
    throw new Error("B1b close: delivery gap emitted while the page was still open")
  }
}

function requestPageClose(page: Page): void {
  try {
    void page.close({ runBeforeUnload: true }).catch(() => undefined)
  } catch {
    // A rejected close command must not hide whether the page actually emitted close.
  }
}

async function waitForCloseTick(
  closed: Promise<"closed" | "timeout">,
  retryMs: number,
  remaining: number,
): Promise<"closed" | "timeout" | "tick"> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const tick = new Promise<"tick">((resolve) => {
    timer = setTimeout(() => resolve("tick"), Math.min(retryMs, remaining))
  })
  const result = await Promise.race([closed, tick])
  if (timer !== undefined) clearTimeout(timer)
  return result
}

/**
 * Chromium can ignore page.close near a navigation commit while the tab stays
 * open. Re-issue the close like a person would, under one bounded close wait.
 */
async function closeAsUser(capture: Capture, retryMs = 250): Promise<number> {
  const page = capture.page
  const deadline = Date.now() + WAIT_MS
  let closeFired = false
  const closed = page.waitForEvent("close", { timeout: WAIT_MS }).then(
    () => {
      closeFired = true
      return "closed" as const
    },
    () => "timeout" as const,
  )
  let requests = 0
  const request = (): void => {
    requests += 1
    requestPageClose(page)
  }
  request()
  while (!closeFired) {
    const remaining = deadline - Date.now()
    if (remaining <= 0) break
    const result = await waitForCloseTick(closed, retryMs, remaining)
    if (result !== "tick") break
    if (page.isClosed()) continue
    if (Date.now() >= deadline) break
    assertRecordingActiveWhileOpen(capture)
    request()
  }
  if (!closeFired) {
    throw new Error(`B1b close: no close event within ${WAIT_MS} ms after ${requests} close request(s)`)
  }
  return requests
}

function expectedSettledSteps(engine: Engine): BrowserNodeData[] {
  return engine === "chromium"
    ? [
        { action: "navigate", url: `${base}/form` },
        { action: "navigate", url: `${base}/second` },
      ]
    : [{ action: "navigate", url: `${base}/second` }]
}

function expectSettledSteps(capture: Capture, expected: readonly BrowserNodeData[]): void {
  if (!isDeepStrictEqual(configs(capture), expected)) throw new Error("B1b settled: unexpected logical steps")
  if (!isDeepStrictEqual(capture.steps.map((step) => step.config), expected)) {
    throw new Error("B1b settled: unexpected raw steps")
  }
}

function expectSettledEvents(capture: Capture, expectedSteps: number): void {
  const ended =
    capture.endedCount() === 1 && countEvents(capture.events, "ended") === 1 && capture.events.at(-1) === "ended"
  if (capture.warnings.length !== 0) throw new Error("B1b settled: unexpected warning")
  if (!ended) throw new Error("B1b settled: unexpected end")
  const listenerEvents =
    countEvents(capture.events, "step") === expectedSteps && capture.events.length === expectedSteps + 1
  if (!listenerEvents) throw new Error("B1b settled: unexpected listener events")
}

function expectSettledNavigationClose(engine: Engine, capture: Capture): void {
  const expected = expectedSettledSteps(engine)
  expectSettledSteps(capture, expected)
  expectSettledEvents(capture, expected.length)
}

async function expectEndedOnce(capture: Capture, timeout = WAIT_MS): Promise<void> {
  await expect.poll(() => capture.endedCount(), { timeout }).toBe(1)
  expect(capture.events.filter((event) => event === "ended")).toHaveLength(1)
}

function safeText(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

/** Capture every console record the recorder might write, without letting it print test data. */
function spyConsole(): { calls: string[]; restore: () => void } {
  const calls: string[] = []
  const methods = ["debug", "info", "warn", "error", "log"] as const
  const spies = methods.map((method) =>
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      calls.push(safeText(args))
    }),
  )
  return {
    calls,
    restore: () => {
      for (const spy of spies) spy.mockRestore()
    },
  }
}

/** Crash the browser with a marker already delivered, and return the final configs. */
async function crashWithMarker(engine: Engine, logs?: { calls: string[] }): Promise<{ delivered: BrowserNodeData[]; warnings: string[]; events: string[] }> {
  const capture = await openRecording("/form", { firefoxServer: true })
  try {
    await waitReady(capture.page)
    await capture.page.locator("#note").fill(MARKER)
    await expect.poll(() => configs(capture).some((config) => config.action === "fill" && config.value === MARKER), { timeout: WAIT_MS }).toBe(true)
    if (engine === "chromium") {
      const cdp = await capture.browser.newBrowserCDPSession()
      void cdp.send("Browser.crash").catch(() => undefined)
    } else {
      capture.firefoxServer?.process().kill("SIGKILL")
    }
    await expectEndedOnce(capture, 10_000)
    await capture.recording.stop()
    const delivered = configs(capture)
    for (const warning of capture.warnings) expect(warning).not.toContain(MARKER)
    const gap = delivered.find(gapStep)
    expect(gap).toBeDefined()
    expect(JSON.stringify(gap)).not.toContain(MARKER)
    if (logs !== undefined) for (const call of logs.calls) expect(call).not.toContain(MARKER)
    return { delivered, warnings: [...capture.warnings], events: [...capture.events] }
  } finally {
    await capture.cleanup()
  }
}

describe("recording stop and crash", () => {
  beforeEach(({ skip }) => {
    if (channel === undefined) skip()
  })

  it.each([0, 50, 150])(
    "B1 click then close after %i ms records the click or marks its loss exactly once",
    async (delayMs) => {
      for (let trial = 0; trial < B1_VITEST_TRIALS; trial += 1) {
        const capture = await openRecording("/form")
        try {
          await waitReady(capture.page)
          await awaitInitialNavigation(engine, capture)
          await capture.page.locator("#action").click()
          if (delayMs > 0) await wait(delayMs)
          await capture.page.close()
          await expectEndedOnce(capture)
          await capture.recording.stop()
          const outcome = await expectClickOracle(capture, engine, 1)
          console.info(`B1 outcome engine=${engine} delayMs=${delayMs} trial=${trial} outcome=${outcome}`)
        } finally {
          await capture.cleanup()
        }
      }
    },
    2 * BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "B1b immediate close after a second navigation records it or marks its loss once, and close after delivery adds none",
    async () => {
      let phase = "start"
      const at = async <T>(name: string, run: () => Promise<T>): Promise<T> => {
        phase = name
        return run()
      }
      const diagnostic = setTimeout(() => {
        console.warn(`B1b still awaiting safe phase: ${phase}`)
      }, 15_000)
      try {
        const first = await at("open first", () => openRecording("/form"))
        try {
          await at("first ready", () => waitReady(first.page))
          await at("first initial navigation", () => awaitInitialNavigation(engine, first))
          phase = "first navigation wait registration"
          const navigated = first.page.waitForEvent("framenavigated", {
            predicate: (frame) => frame === first.page.mainFrame() && new URL(frame.url()).pathname === "/second",
            timeout: WAIT_MS,
          })
          await at("first second navigation trigger", async () => {
            await first.page.evaluate(() => {
              window.location.href = "/second"
            })
          })
          await at("first navigation event", () => navigated)
          const closeRequests = await at("first close event", () => closeAsUser(first))
          console.info(`B1b close requests engine=${engine} count=${closeRequests}`)
          await at("first ended", () => expectEndedOnce(first))
          const outcome = await expectOracle(first, engine, { kind: "navigate" })
          console.info(`B1b outcome engine=${engine} outcome=${outcome}`)
        } finally {
          await at("first cleanup", () => first.cleanup())
        }

        const idle = await at("open idle", () => openRecording("/form"))
        try {
          await at("idle ready", () => waitReady(idle.page))
          await at("idle initial navigation", () => awaitInitialNavigation(engine, idle))
          phase = "idle navigation wait registration"
          const navigated = idle.page.waitForEvent("framenavigated", {
            predicate: (frame) => frame === idle.page.mainFrame() && new URL(frame.url()).pathname === "/second",
            timeout: WAIT_MS,
          })
          await at("idle second navigation trigger", async () => {
            await idle.page.evaluate(() => {
              window.location.href = "/second"
            })
          })
          await at("idle navigation event", () => navigated)
          await at("idle delivered second navigation", () =>
            expect
              .poll(
                () =>
                  configs(idle).some((config) =>
                    isDeepStrictEqual(config, { action: "navigate", url: `${base}/second` }),
                  ),
                { timeout: WAIT_MS },
              )
              .toBe(true),
          )
          const closeRequests = await at("idle close event", () => closeAsUser(idle))
          console.info(`B1b close requests engine=${engine} count=${closeRequests}`)
          await at("idle ended", () => expectEndedOnce(idle))
          expectSettledNavigationClose(engine, idle)
        } finally {
          await at("idle cleanup", () => idle.cleanup())
        }
      } finally {
        clearTimeout(diagnostic)
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "B1b forced navigation loss control: withheld second navigation notification ends with one final gap",
    async () => {
      const capture = await openRecording("/form")
      let interception: ClickInterception | undefined
      try {
        await waitReady(capture.page)
        await awaitInitialNavigation(engine, capture)
        interception = interceptClassifiedSecondNavigations(capture)
        expect(interception.installed).toBe(true)
        const navigated = capture.page.waitForEvent("framenavigated", {
          predicate: (frame) => frame === capture.page.mainFrame() && new URL(frame.url()).pathname === "/second",
          timeout: WAIT_MS,
        })
        await capture.page.evaluate(() => {
          window.location.href = "/second"
        })
        await navigated
        // Keep the withheld navigation inside the 1 s risk window while avoiding the commit close-drop race.
        await wait(100)
        const closeRequests = await closeAsUser(capture, 100)
        console.info(`B1b close requests engine=${engine} count=${closeRequests}`)
        await expectEndedOnce(capture)
        expect(await expectOracle(capture, engine, { kind: "navigate" })).toBe("loss")
      } finally {
        interception?.restore()
        await capture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "B1c double click then close records the double click or marks its loss exactly once",
    async () => {
      const capture = await openRecording("/form")
      try {
        await waitReady(capture.page)
        await awaitInitialNavigation(engine, capture)
        await capture.page.locator("#action").dblclick()
        await capture.page.close()
        await expectEndedOnce(capture)
        await capture.recording.stop()
        await expectClickOracle(capture, engine, 2)
      } finally {
        await capture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "B2 regression guard: Stop after typing keeps the final fill and adds no gap, and Stop after a click keeps the click and adds no gap",
    async () => {
      const typed = await openRecording("/form")
      try {
        await waitReady(typed.page)
        await typed.page.locator("#note").click()
        await typed.page.keyboard.type("abc")
        const timeoutSpy = vi.spyOn(globalThis, "setTimeout")
        const started = Date.now()
        await typed.recording.stop()
        const delays = timeoutSpy.mock.calls.map((call) => call[1])
        timeoutSpy.mockRestore()
        expect(delays).not.toContain(600)
        expect(Date.now() - started).toBeLessThan(5_000)
        await expectEndedOnce(typed)
        const delivered = configs(typed)
        expect(delivered.filter((config) => config.action === "fill" && config.value === "abc")).toHaveLength(1)
        expect(deliveryGaps(typed)).toHaveLength(0)
      } finally {
        await typed.cleanup()
      }

      const clicked = await openRecording("/form")
      try {
        await waitReady(clicked.page)
        await clicked.page.locator("#action").click()
        const timeoutSpy = vi.spyOn(globalThis, "setTimeout")
        const started = Date.now()
        await clicked.recording.stop()
        const delays = timeoutSpy.mock.calls.map((call) => call[1])
        timeoutSpy.mockRestore()
        expect(delays).not.toContain(600)
        expect(Date.now() - started).toBeLessThan(5_000)
        await expectEndedOnce(clicked)
        const delivered = configs(clicked)
        expect(
          delivered.some(
            (config) =>
              config.action === "click" &&
              config.locator.kind === "role" &&
              config.locator.name === "Action",
          ),
        ).toBe(true)
        expect(deliveryGaps(clicked)).toHaveLength(0)
      } finally {
        await clicked.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "Stop keeps the last steps after quick choices that each reload a page that never settles",
    async (context) => {
      if (channel === undefined) context.skip()
      const capture = await openRecording("/ticking")
      try {
        for (let choice = 0; choice < 7; choice += 1) {
          await waitForRecordingMode(capture.page, WAIT_MS)
          const reloaded = capture.page.waitForEvent("domcontentloaded")
          await capture.page.getByLabel("Size").selectOption("L")
          await reloaded
          await wait(600)
        }
        await capture.page.getByLabel("Note").fill("kept")
        await capture.page.getByRole("button", { name: "Done" }).click()
        await capture.recording.stop()
        expect(configs(capture).map((config) => config.action).filter((action) => action !== "navigate")).toEqual([
          ...Array.from({ length: 7 }, () => "select"),
          "fill",
          "click",
        ])
      } finally {
        await capture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "B3a typing burst under a large throttle delivers the first fill, coalesces updates, and Stop flushes the latest exact fill with no timer left",
    async () => {
      const LARGE_THROTTLE_MS = 60_007
      const timers = new Map<ReturnType<typeof setTimeout>, number>()
      const originalSetTimeout = globalThis.setTimeout
      const originalClearTimeout = globalThis.clearTimeout
      const setSpy = vi.spyOn(globalThis, "setTimeout").mockImplementation(((handler: Parameters<typeof setTimeout>[0], delay?: number, ...args: unknown[]) => {
        const handle = originalSetTimeout(handler, delay, ...args)
        if (delay === LARGE_THROTTLE_MS) timers.set(handle, delay)
        return handle
      }) as typeof setTimeout)
      const clearSpy = vi.spyOn(globalThis, "clearTimeout").mockImplementation(((handle?: ReturnType<typeof setTimeout>) => {
        if (handle !== undefined) timers.delete(handle)
        originalClearTimeout(handle)
      }) as typeof clearTimeout)
      const capture = await openRecording("/form", { throttleMs: LARGE_THROTTLE_MS })
      try {
        await waitReady(capture.page)
        await capture.page.locator("#note").focus()
        await capture.page.keyboard.type("abcd", { delay: 15 })
        await expect
          .poll(
            () => {
              const fills = capture.steps.filter((step) => step.config.action === "fill")
              const first = fills.at(0)
              return fills.length === 1 && first?.config.action === "fill" && first.config.value === "a" && timers.size > 0
            },
            { timeout: WAIT_MS },
          )
          .toBe(true)
        const beforeStop = capture.steps.filter((step) => step.config.action === "fill")
        expect(beforeStop).toHaveLength(1)
        expect(beforeStop[0]?.config).toMatchObject({ action: "fill", value: "a" })
        expect(timers.size).toBeGreaterThan(0)
        await capture.recording.stop()
        await expectEndedOnce(capture)
        const fills = capture.steps.filter((step) => step.config.action === "fill")
        expect(fills.map((step) => (step.config.action === "fill" ? step.config.value : ""))).toEqual(["a", "abcd"])
        expect(timers.size).toBe(0)
        const afterEnd = capture.steps.length
        await wait(150)
        expect(capture.steps.length).toBe(afterEnd)
      } finally {
        await capture.cleanup()
        setSpy.mockRestore()
        clearSpy.mockRestore()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "B3b control: the throttle timer delivers the coalesced latest fill once without Stop",
    async () => {
      // Far longer than typing three characters, so only the timer can deliver the final text.
      const THROTTLE_MS = 2_000
      const capture = await openRecording("/form", { throttleMs: THROTTLE_MS })
      try {
        await waitReady(capture.page)
        await capture.page.locator("#note").focus()
        await capture.page.keyboard.type("abc", { delay: 15 })
        await expect
          .poll(
            () => {
              const fills = capture.steps.filter((step) => step.config.action === "fill")
              const first = fills.at(0)
              return fills.length >= 1 && first?.config.action === "fill" && first.config.value === "a"
            },
            { timeout: WAIT_MS },
          )
          .toBe(true)
        expect(capture.endedCount()).toBe(0)
        await expect
          .poll(() => {
            const fills = capture.steps.filter((step) => step.config.action === "fill")
            return fills.at(-1)?.config.action === "fill" ? fills.at(-1)?.config.value : undefined
          }, { timeout: THROTTLE_MS + WAIT_MS })
          .toBe("abc")
        // Stop has not been called: the throttle timer delivered the last text once.
        expect(capture.endedCount()).toBe(0)
        await wait(250)
        const fills = capture.steps.filter((step) => step.config.action === "fill")
        expect(fills.map((step) => (step.config.action === "fill" ? step.config.value : ""))).toEqual(["a", "abc"])
        expect(capture.endedCount()).toBe(0)
        await capture.recording.stop()
        await expectEndedOnce(capture)
        expect(capture.steps.filter((step) => step.config.action === "fill")).toHaveLength(2)
      } finally {
        await capture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "B3c a new step flushes the coalesced pending typing update before itself",
    async () => {
      const capture = await openRecording("/form", { throttleMs: 60_007 })
      try {
        await waitReady(capture.page)
        await capture.page.locator("#note").focus()
        await capture.page.keyboard.type("abcd", { delay: 15 })
        await expect
          .poll(
            () => {
              const fills = capture.steps.filter((step) => step.config.action === "fill")
              const first = fills.at(0)
              return fills.length === 1 && first?.config.action === "fill" && first.config.value === "a"
            },
            { timeout: WAIT_MS },
          )
          .toBe(true)
        const beforeNext = capture.steps.filter((step) => step.config.action === "fill")
        expect(beforeNext).toHaveLength(1)
        expect(beforeNext[0]?.config).toMatchObject({ action: "fill", value: "a" })
        await capture.page.locator("#a").fill("next")
        await expect
          .poll(() => capture.steps.some((step) => step.config.action === "fill" && step.config.value === "next"), { timeout: WAIT_MS })
          .toBe(true)
        const fills = capture.steps.filter((step) => step.config.action === "fill")
        expect(fills.map((step) => (step.config.action === "fill" ? step.config.value : ""))).toEqual(["a", "abcd", "next"])
        await capture.recording.stop()
        await expectEndedOnce(capture)
      } finally {
        await capture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "B3d a throwing step listener during the finish flush still delivers one delivery-unproven gap last",
    async () => {
      const attempts: string[] = []
      const capture = await openRecording("/form", {
        throttleMs: 60_007,
        step: (step) => {
          const label = step.config.action === "fill" ? `fill:${step.config.value}` : `${step.config.action}:${step.config.reason ?? ""}`
          attempts.push(label)
          if (label === "fill:abcd") throw new Error(`injected flush failure for ${MARKER}`)
        },
      })
      try {
        await waitReady(capture.page)
        await capture.page.locator("#note").focus()
        await capture.page.keyboard.type("abcd", { delay: 15 })
        await capture.recording.stop()
        await expectEndedOnce(capture)
        const delivered = attempts.filter((attempt) => attempt !== "navigate:")
        expect(delivered).toEqual(["fill:a", "fill:abcd", "needs-review:delivery-unproven"])
        expect(deliveryGaps(capture)).toHaveLength(1)
        expect(configs(capture).at(-1)).toEqual({ action: "needs-review", reason: "delivery-unproven" })
        expect(capture.warnings).toContain(DELIVERY_WARNING)
        expect(capture.events.filter((event) => event === "ended")).toHaveLength(1)
      } finally {
        await capture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "B3g a throwing converter.finish still resolves Stop with later steps delivered and one delivery-unproven gap last",
    async () => {
      const finishSpy = vi.spyOn(RecordingConverter.prototype, "finish").mockImplementationOnce(() => {
        throw new Error(`injected finish failure for ${MARKER}`)
      })
      const logs = spyConsole()
      const capture = await openRecording("/form", { throttleMs: 60_007 })
      try {
        await waitReady(capture.page)
        await capture.page.locator("#note").focus()
        await capture.page.keyboard.type("abcd", { delay: 15 })
        await expect.poll(() => capture.steps.some((step) => step.config.action === "fill"), { timeout: WAIT_MS }).toBe(true)
        await expect(capture.recording.stop()).resolves.toBeUndefined()
        await expectEndedOnce(capture)
        const delivered = configs(capture)
        expect(delivered.filter(gapStep)).toHaveLength(1)
        expect(delivered.at(-1)).toEqual({ action: "needs-review", reason: "delivery-unproven" })
        expect(capture.warnings).toContain(DELIVERY_WARNING)
        for (const warning of capture.warnings) expect(warning).not.toContain(MARKER)
        for (const call of logs.calls) expect(call).not.toContain(MARKER)
        expect(JSON.stringify(capture.steps)).not.toContain(MARKER)
      } finally {
        finishSpy.mockRestore()
        logs.restore()
        await capture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "B3e Stop sends a withheld secret's final converter update through the same step dedupe and flushes it before one gap last",
    async () => {
      const secret = "fixture-pass-2468"
      const attempts: string[] = []
      const capture = await openRecording("/form", {
        throttleMs: 60_007,
        secrets: { TEST_SECRET: secret },
        step: (step) => {
          const label = step.config.action === "fill" ? `fill:${step.config.value}` : `${step.config.action}:${step.config.reason ?? ""}`
          attempts.push(label)
          if (step.config.action === "fill" && step.config.value.startsWith("{{secrets.")) {
            throw new Error(`injected finish failure for ${MARKER}`)
          }
        },
      })
      try {
        await waitReady(capture.page)
        await capture.page.locator("#note").focus()
        await capture.page.keyboard.type("fixture", { delay: 15 })
        expect(JSON.stringify(capture.steps)).not.toContain("fixture")
        await capture.recording.stop()
        await expectEndedOnce(capture)
        const delivered = attempts.filter((attempt) => attempt !== "navigate:")
        expect(delivered).toEqual(["fill:f", "fill:fix", "fill:{{secrets.UNSET_SECRET_1}}", "needs-review:delivery-unproven"])
        expect(deliveryGaps(capture)).toHaveLength(1)
        expect(configs(capture).at(-1)).toEqual({ action: "needs-review", reason: "delivery-unproven" })
        expect(capture.warnings).toContain(DELIVERY_WARNING)
        expect(JSON.stringify(capture.steps)).not.toContain("fixture")
      } finally {
        await capture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "B3f sealing after a drain timeout still flushes the coalesced pending fill before one gap last and emits nothing later",
    async () => {
      const capture = await openRecording("/form", { throttleMs: 60_007, drainBudgetMs: 1 })
      try {
        await waitReady(capture.page)
        await capture.page.locator("#note").focus()
        // The recorder asks about a field at the first key of typing into it.
        // #b is gone by then, so that query outlasts the drain budget.
        await capture.page.evaluate(() => {
          const gone = document.getElementById("b")
          gone?.addEventListener("input", () => gone.remove())
        })
        await capture.page.keyboard.type("ab", { delay: 30 })
        await capture.page.locator("#b").focus()
        await capture.page.keyboard.type("z")
        await capture.recording.stop()
        await expectEndedOnce(capture)
        const fillsBeforeWait = capture.steps.filter((step) => step.config.action === "fill")
        expect(fillsBeforeWait.map((step) => (step.config.action === "fill" ? step.config.value : ""))).toEqual(["a", "ab"])
        expect(deliveryGaps(capture)).toHaveLength(1)
        expect(configs(capture).at(-1)).toEqual({ action: "needs-review", reason: "delivery-unproven" })
        await wait(1_200)
        const fillsAfterWait = capture.steps.filter((step) => step.config.action === "fill")
        expect(fillsAfterWait).toHaveLength(2)
        expect(deliveryGaps(capture)).toHaveLength(1)
        expect(capture.events.filter((event) => event === "ended")).toHaveLength(1)
      } finally {
        await capture.cleanup()
      }
    },
    2 * BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "B3 a throwing step listener still delivers later steps and one delivery-unproven gap last, and a throwing warning listener still ends once",
    async () => {
      const logs = spyConsole()
      let calls = 0
      const first = await openRecording("/form", {
        step: () => {
          calls += 1
          if (calls === 2) throw new Error(`injected listener failure for ${MARKER}`)
        },
      })
      try {
        await waitReady(first.page)
        await first.page.locator("#a").fill("first")
        await first.page.locator("#b").fill(MARKER)
        await expect.poll(() => calls, { timeout: WAIT_MS }).toBeGreaterThanOrEqual(2)
        await first.page.locator("#c").fill("third")
        await expect.poll(() => configs(first).some((config) => config.action === "fill" && config.value === "third"), { timeout: WAIT_MS }).toBe(true)
        await first.recording.stop()
        await expectEndedOnce(first)
        const delivered = configs(first)
        expect(delivered.some((config) => config.action === "fill" && config.value === "third")).toBe(true)
        expect(delivered.some((config) => config.action === "needs-review" && config.reason === "processing-error")).toBe(false)
        expect(deliveryGaps(first)).toHaveLength(1)
        expect(delivered.at(-1)).toEqual({ action: "needs-review", reason: "delivery-unproven" })
        expect(first.warnings).toContain(DELIVERY_WARNING)
        for (const warning of first.warnings) expect(warning).not.toContain(MARKER)
        expect(JSON.stringify(delivered.at(-1))).not.toContain(MARKER)
        for (const call of logs.calls) expect(call).not.toContain(MARKER)
      } finally {
        await first.cleanup()
      }

      let attemptedWarnings = 0
      let attemptedFixedWarning = false
      const throwingWarning: OpenHooks = {
        warning: (warning) => {
          attemptedWarnings += 1
          if (warning === DELIVERY_WARNING) attemptedFixedWarning = true
          throw new Error(`injected warning failure for ${MARKER}`)
        },
      }
      const second = await openRecording("/form", throwingWarning)
      let interception: ClickInterception | undefined
      try {
        await waitReady(second.page)
        await awaitInitialNavigation(engine, second)
        interception = interceptClassifiedClicks(second)
        expect(interception.installed).toBe(true)
        await second.page.locator("#action").click()
        await second.page.close()
        await expectEndedOnce(second)
        await second.recording.stop()
        expect(attemptedWarnings).toBe(1)
        expect(attemptedFixedWarning).toBe(true)
        const gaps = deliveryGaps(second)
        expect(gaps).toHaveLength(1)
        expect(configs(second).at(-1)).toEqual({ action: "needs-review", reason: "delivery-unproven" })
        expect(second.events.at(-1)).toBe("ended")
        for (const call of logs.calls) expect(call).not.toContain(MARKER)
      } finally {
        interception?.restore()
        await second.cleanup()
        logs.restore()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "B4 browser crash delivers the steps before it, one gap last, ended once, and leaks no marker",
    async () => {
      const logs = spyConsole()
      try {
        const { delivered, warnings, events } = await crashWithMarker(engine, logs)
        expect(delivered.some((config) => config.action === "fill" && config.value === MARKER)).toBe(true)
        expect(delivered.filter(gapStep)).toHaveLength(1)
        expect(delivered.at(-1)).toEqual({ action: "needs-review", reason: "delivery-unproven" })
        expect(events.filter((event) => event === "ended")).toHaveLength(1)
        expect(warnings).toContain(DELIVERY_WARNING)
        for (const warning of warnings) expect(warning).not.toContain(MARKER)
        for (const call of logs.calls) expect(call).not.toContain(MARKER)
      } finally {
        logs.restore()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "B6 a drain past its deadline delivers one gap and nothing after ended",
    async () => {
      // A navigated click usually keeps its outcome check queued while ending,
      // past the 1 ms drain deadline; under heavy load it can finish before the
      // drain starts.
      const capture = await openRecording("/navigate", { drainBudgetMs: 1 })
      try {
        await waitReady(capture.page)
        await capture.page.locator("#go").click()
        await capture.page.waitForURL(/\/second$/, { waitUntil: "commit" })
        await expect.poll(() => configs(capture).some((config) => config.action === "click"), { timeout: WAIT_MS }).toBe(true)
        await capture.recording.stop()
        await expectEndedOnce(capture)
        await wait(100)
        expect(deliveryGaps(capture)).toHaveLength(1)
        expect(configs(capture).at(-1)).toEqual({ action: "needs-review", reason: "delivery-unproven" })
        expect(capture.events.at(-1)).toBe("ended")
        expect(capture.events.filter((event) => event === "ended")).toHaveLength(1)
      } finally {
        await capture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "B7 concurrent stop, page close and browser close end once with at most one gap and the same stop promise",
    async () => {
      const capture = await openRecording("/form")
      try {
        await waitReady(capture.page)
        const first = capture.recording.stop()
        const second = capture.recording.stop()
        expect(second).toBe(first)
        const pageClosing = capture.page.close().catch(() => undefined)
        const browserClosing = capture.browser.close().catch(() => undefined)
        await Promise.all([first, pageClosing, browserClosing])
        await capture.recording.stop()
        await expectEndedOnce(capture)
        expect(deliveryGaps(capture).length).toBeLessThanOrEqual(1)
      } finally {
        await capture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "B9 a crash gap survives the schema, export and reopen, and the CLI refuses it with exit 1",
    async () => {
      const { delivered } = await crashWithMarker(engine)
      expect(delivered.filter(gapStep)).toHaveLength(1)
      const workflow = serialize(delivered)
      try {
        const result = await replayCli(workflow.file, channel!)
        expect(result.code).toBe(1)
        expect(result.stdout).toContain("delivery-unproven")
      } finally {
        fs.rmSync(workflow.dir, { recursive: true, force: true })
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "NC1 click then settle then Stop adds no gap",
    async () => {
      const capture = await openRecording("/form")
      try {
        await waitReady(capture.page)
        await capture.page.locator("#action").click()
        await wait(1_000)
        await capture.recording.stop()
        await expectEndedOnce(capture)
        expect(deliveryGaps(capture)).toHaveLength(0)
      } finally {
        await capture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "NC2a idle close after the risk window adds no gap",
    async () => {
      const capture = await openRecording("/form")
      try {
        await waitReady(capture.page)
        await wait(1_200)
        await capture.page.close()
        await expectEndedOnce(capture)
        await capture.recording.stop()
        expect(deliveryGaps(capture)).toHaveLength(0)
      } finally {
        await capture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "NC2b a delivered click then immediate close keeps the click and adds no gap",
    async () => {
      const capture = await openRecording("/form")
      try {
        await waitReady(capture.page)
        await capture.page.locator("#action").click()
        await expect
          .poll(() => configs(capture).some((config) => isExactActionClick(config, 1)), { timeout: WAIT_MS })
          .toBe(true)
        await capture.page.close()
        await expectEndedOnce(capture)
        await capture.recording.stop()
        expect(await expectClickOracle(capture, engine, 1)).toBe("click")
      } finally {
        await capture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "NC2c click then type then immediate close keeps the fill and adds no gap",
    async () => {
      const capture = await openRecording("/form")
      try {
        await waitReady(capture.page)
        await capture.page.locator("#note").click()
        await capture.page.keyboard.type("abc")
        await capture.page.close()
        await expectEndedOnce(capture)
        await capture.recording.stop()
        expect(
          configs(capture).some(
            (config) =>
              config.action === "fill" &&
              config.locator.kind === "role" &&
              config.locator.name === "Note",
          ),
        ).toBe(true)
        expect(deliveryGaps(capture)).toHaveLength(0)
      } finally {
        await capture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "NC2d keyboard activation then immediate close keeps the press and adds no gap",
    async () => {
      const capture = await openRecording("/form")
      try {
        await waitReady(capture.page)
        await capture.page.locator("#action").focus()
        await capture.page.keyboard.press("Enter")
        await capture.page.close()
        await expectEndedOnce(capture)
        await capture.recording.stop()
        expect(configs(capture).some((config) => config.action === "press" || config.action === "click")).toBe(true)
        expect(deliveryGaps(capture)).toHaveLength(0)
      } finally {
        await capture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "NC2e a risky input older than the window with no action adds no gap on close",
    async () => {
      const capture = await openRecording("/form")
      try {
        await waitReady(capture.page)
        await capture.page.mouse.click(700, 500)
        await wait(1_200)
        await capture.page.close()
        await expectEndedOnce(capture)
        await capture.recording.stop()
        expect(deliveryGaps(capture)).toHaveLength(0)
      } finally {
        await capture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "B10 Stop during the close grace after a risky close still ends with one gap last, and idle close then Stop adds none",
    async () => {
      const risky = await openRecording("/form")
      let interception: ClickInterception | undefined
      try {
        await waitReady(risky.page)
        await awaitInitialNavigation(engine, risky)
        interception = interceptClassifiedClicks(risky)
        expect(interception.installed).toBe(true)
        await risky.page.locator("#action").click()
        const closed = new Promise<void>((resolve) => risky.page.once("close", () => resolve()))
        const closing = risky.page.close().catch(() => undefined)
        await closed
        await risky.recording.stop()
        await closing
        await expectEndedOnce(risky)
        expect(deliveryGaps(risky)).toHaveLength(1)
        expect(configs(risky).at(-1)).toEqual({ action: "needs-review", reason: "delivery-unproven" })
        expect(risky.events.filter((event) => event === "ended")).toHaveLength(1)
        expect(await expectClickOracle(risky, engine, 1)).toBe("loss")
      } finally {
        interception?.restore()
        await risky.cleanup()
      }

      const idle = await openRecording("/form")
      try {
        await waitReady(idle.page)
        await awaitInitialNavigation(engine, idle)
        const closed = new Promise<void>((resolve) => idle.page.once("close", () => resolve()))
        const closing = idle.page.close().catch(() => undefined)
        await closed
        await idle.recording.stop()
        await closing
        await expectEndedOnce(idle)
        expect(deliveryGaps(idle)).toHaveLength(0)
        expect(idle.events.filter((event) => event === "ended")).toHaveLength(1)
      } finally {
        await idle.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )
})

describe("recording stop and crash controls", () => {
  beforeEach(({ skip }) => {
    if (channel === undefined) skip()
  })

  it(
    "B10 startup close control: immediate close and Stop either delivers the initial navigation with no gap or misses it with one final gap",
    async () => {
      const capture = await openRecording("/form", {}, true)
      try {
        await waitReady(capture.page)
        const closed = new Promise<void>((resolve) => capture.page.once("close", () => resolve()))
        const closing = capture.page.close().catch(() => undefined)
        await closed
        await capture.recording.stop()
        await closing
        await expectEndedOnce(capture)
        const delivered = configs(capture)
        const navigations = delivered.filter((config) => config.action === "navigate")
        if (navigations.length === 1) {
          expect(navigations).toEqual([{ action: "navigate", url: `${base}/form` }])
          expect(deliveryGaps(capture)).toHaveLength(0)
        } else {
          expect(navigations).toHaveLength(0)
          expect(deliveryGaps(capture)).toHaveLength(1)
          expect(delivered.at(-1)).toEqual({ action: "needs-review", reason: "delivery-unproven" })
        }
      } finally {
        await capture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "B10 open-page immediate Stop control: the initial navigation is delivered with no gap",
    async () => {
      const capture = await openRecording("/form", {}, true)
      try {
        await waitReady(capture.page)
        await capture.recording.stop()
        await expectEndedOnce(capture)
        const delivered = configs(capture)
        expect(delivered.filter((config) => config.action === "navigate")).toEqual([
          { action: "navigate", url: `${base}/form` },
        ])
        expect(deliveryGaps(capture)).toHaveLength(0)
      } finally {
        await capture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "B5 page crash ends the recording by itself with one gap",
    async (context) => {
      // Page.crash is a CDP command; Firefox's Playwright build exposes no page-crash API (B4 covers browser crash).
      // fallow-ignore-next-line weakened-tests -- CDP-only crash API, stated above.
      if (channel === "firefox") return context.skip()
      const capture = await openRecording("/form")
      try {
        await waitReady(capture.page)
        const session = await capture.page.context().newCDPSession(capture.page)
        void session.send("Page.crash").catch(() => undefined)
        await expectEndedOnce(capture, 8_000)
        await capture.recording.stop()
        expect(deliveryGaps(capture)).toHaveLength(1)
        expect(configs(capture).at(-1)).toEqual({ action: "needs-review", reason: "delivery-unproven" })
      } finally {
        await capture.cleanup()
      }
    },
    BROWSER_TEST_TIMEOUT_MS,
  )

  it(
    "B8 regression guard: a failed start publishes nothing (Firefox starts by attach)",
    async () => {
      const steps: RecordedBrowserStep[] = []
      const warnings: string[] = []
      let ended = 0
      await expect(
        BrowserRecording.start({
          launch: { headless: true, channel: channel! },
          startUrl: "http://127.0.0.1:1/",
          values: { env: {}, secrets: {} },
          takenSecretNames: new Set<string>(),
          newStepId: () => "failed-start",
          listener: {
            step: (step) => steps.push(step),
            warning: (warning) => warnings.push(warning),
            ended: () => {
              ended += 1
            },
          },
        }),
      ).rejects.toThrow(/^Browser step: the start page could not be opened/)
      await wait(500)
      expect(ended).toBe(0)
      expect(steps).toEqual([])
      expect(warnings).toEqual([])
    },
    BROWSER_TEST_TIMEOUT_MS,
  )
})

describe("click outcome oracle negative controls", () => {
  function oracleStep(stepId: string, config: BrowserNodeData): RecordedBrowserStep {
    return { stepId, config }
  }

  function oracleNavigateStep(): RecordedBrowserStep {
    return oracleStep("navigate", { action: "navigate", url: `${base}/form` })
  }

  function oracleNavigateSecondStep(stepId = "second", url = `${base}/second`): RecordedBrowserStep {
    return oracleStep(stepId, { action: "navigate", url })
  }

  function oracleClickStep(stepId: string, clickCount: 1 | 2, name = "Action"): RecordedBrowserStep {
    return oracleStep(stepId, {
      action: "click",
      locator: { kind: "role", role: "button", name, exact: true },
      ...(clickCount === 2 ? { clickCount: 2 } : {}),
    })
  }

  function oracleGapStep(
    stepId: string,
    reason: "delivery-unproven" | "processing-error" = "delivery-unproven",
    withLocator = false,
  ): RecordedBrowserStep {
    return oracleStep(stepId, {
      action: "needs-review",
      reason,
      ...(withLocator ? { locator: { kind: "role", role: "button", name: "Action", exact: true } } : {}),
    })
  }

  function oracleFillStep(stepId: string): RecordedBrowserStep {
    return oracleStep(stepId, {
      action: "fill",
      locator: { kind: "role", role: "textbox", name: "Note", exact: true },
      value: "x",
    })
  }

  function oracleObservation(
    engine: Engine,
    suffix: readonly RecordedBrowserStep[],
    options: { warnings?: readonly string[]; events?: readonly string[]; endedCount?: number } = {},
  ): OracleObservation {
    const steps = [...(engine === "chromium" ? [oracleNavigateStep()] : []), ...suffix]
    const warnings = options.warnings ?? []
    return {
      steps,
      warnings,
      events: options.events ?? [...steps.map(() => "step"), ...warnings.map(() => "warning"), "ended"],
      endedCount: options.endedCount ?? 1,
    }
  }

  function oracleMessage(reason: string, steps: readonly RecordedBrowserStep[]): string {
    const described = steps.map((step) => `id=${step.stepId} action=${step.config.action}`)
    return `click oracle: ${reason}; received steps [${described.join(", ")}]`
  }

  function expectDiagnosticOnly(message: string): void {
    expect(message).toMatch(
      /^click oracle: [a-z -]+; received steps \[(?:id=[^\s,]+ action=[a-z-]+(?:, id=[^\s,]+ action=[a-z-]+)*)?\]$/,
    )
    expect(message).not.toContain(base)
    expect(message).not.toContain("Action")
    expect(message).not.toContain("Other")
    expect(message).not.toContain("Note")
    expect(message).not.toContain("textbox")
    expect(message).not.toContain('"x"')
    expect(message).not.toContain("processing-error")
  }

  function rejectedMessage(engine: Engine, clickCount: 1 | 2, observation: OracleObservation): string {
    let message = ""
    try {
      judgeClickOracle(engine, clickCount, observation)
    } catch (error) {
      message = error instanceof Error ? error.message : String(error)
    }
    expectDiagnosticOnly(message)
    return message
  }

  it("accepts exact single/double click and loss shapes for both engines", () => {
    expect(
      judgeOracle(
        "chromium",
        { kind: "navigate" },
        oracleObservation("chromium", [oracleNavigateSecondStep()], { events: ["step", "step", "ended"] }),
      ),
    ).toBe("navigate")
    expect(
      judgeOracle(
        "firefox",
        { kind: "navigate" },
        oracleObservation("firefox", [oracleNavigateSecondStep()], { events: ["step", "ended"] }),
      ),
    ).toBe("navigate")
    expect(
      judgeOracle(
        "chromium",
        { kind: "navigate" },
        oracleObservation("chromium", [oracleGapStep("gap")], {
          warnings: [DELIVERY_WARNING],
          events: ["step", "warning", "step", "ended"],
        }),
      ),
    ).toBe("loss")
    expect(
      judgeClickOracle(
        "chromium",
        1,
        oracleObservation("chromium", [oracleClickStep("click", 1)], { events: ["step", "step", "ended"] }),
      ),
    ).toBe("click")
    expect(
      judgeClickOracle(
        "firefox",
        1,
        oracleObservation("firefox", [oracleClickStep("click", 1)], { events: ["step", "ended"] }),
      ),
    ).toBe("click")
    expect(
      judgeClickOracle(
        "chromium",
        1,
        oracleObservation("chromium", [oracleGapStep("gap")], {
          warnings: [DELIVERY_WARNING],
          events: ["step", "warning", "step", "ended"],
        }),
      ),
    ).toBe("loss")
    expect(
      judgeClickOracle(
        "chromium",
        2,
        oracleObservation("chromium", [oracleClickStep("click", 2)], { events: ["step", "step", "ended"] }),
      ),
    ).toBe("click")
    expect(
      judgeClickOracle(
        "firefox",
        2,
        oracleObservation("firefox", [oracleGapStep("gap")], {
          warnings: [DELIVERY_WARNING],
          events: ["warning", "step", "ended"],
        }),
      ),
    ).toBe("loss")
  })

  it("accepts half a double click only when a gap marks the rest as lost", () => {
    const marked = { warnings: [DELIVERY_WARNING], events: ["step", "warning", "step", "ended"] }
    const half = oracleClickStep("half", 1)
    expect(judgeClickOracle("firefox", 2, oracleObservation("firefox", [half, oracleGapStep("gap")], marked))).toBe("loss")
    const unmarked = oracleObservation("firefox", [half], { events: ["step", "ended"] })
    expect(rejectedMessage("firefox", 2, unmarked)).toBe(oracleMessage("wrong click step", unmarked.steps))
    const threeClicks = oracleObservation("firefox", [half, oracleClickStep("click", 2)], { events: ["step", "step", "ended"] })
    expect(rejectedMessage("firefox", 2, threeClicks)).toBe(oracleMessage("wrong raw step count", threeClicks.steps))
  })

  const rejectedCases: readonly {
    readonly name: string
    readonly engine: Engine
    readonly clickCount: 1 | 2
    readonly observation: () => OracleObservation
    readonly reason: string
  }[] = [
    {
      name: "Chromium silent loss with no suffix",
      engine: "chromium",
      clickCount: 1,
      observation: () => oracleObservation("chromium", [], { events: ["step", "ended"] }),
      reason: "wrong raw step count",
    },
    {
      name: "Firefox silent loss with no suffix",
      engine: "firefox",
      clickCount: 1,
      observation: () => oracleObservation("firefox", [], { events: ["ended"] }),
      reason: "wrong raw step count",
    },
    {
      name: "wrong click target",
      engine: "chromium",
      clickCount: 1,
      observation: () => oracleObservation("chromium", [oracleClickStep("click", 1, "Other")], {
        events: ["step", "step", "ended"],
      }),
      reason: "wrong click step",
    },
    {
      name: "duplicate click outputs",
      engine: "chromium",
      clickCount: 1,
      observation: () => oracleObservation("chromium", [oracleClickStep("click1", 1), oracleClickStep("click2", 1)], {
        events: ["step", "step", "step", "ended"],
      }),
      reason: "wrong raw step count",
    },
    {
      name: "duplicate outputs collapsing on one step id",
      engine: "chromium",
      clickCount: 1,
      observation: () => oracleObservation("chromium", [oracleClickStep("click", 1), oracleClickStep("click", 1)], {
        events: ["step", "step", "step", "ended"],
      }),
      reason: "wrong raw step count",
    },
    {
      name: "duplicate step id across prefix and suffix",
      engine: "chromium",
      clickCount: 1,
      observation: () => oracleObservation("chromium", [oracleClickStep("navigate", 1)], {
        events: ["step", "step", "ended"],
      }),
      reason: "duplicate raw step id",
    },
    {
      name: "click plus delivery gap",
      engine: "chromium",
      clickCount: 1,
      observation: () => oracleObservation("chromium", [oracleClickStep("click", 1), oracleGapStep("gap")], {
        warnings: [DELIVERY_WARNING],
        events: ["step", "step", "warning", "step", "ended"],
      }),
      reason: "wrong raw step count",
    },
    {
      name: "other gap reason",
      engine: "chromium",
      clickCount: 1,
      observation: () => oracleObservation("chromium", [oracleGapStep("gap", "processing-error")], {
        events: ["step", "step", "ended"],
      }),
      reason: "unexpected gap step",
    },
    {
      name: "delivery gap carrying a locator",
      engine: "chromium",
      clickCount: 1,
      observation: () => oracleObservation("chromium", [oracleGapStep("gap", "delivery-unproven", true)], {
        warnings: [DELIVERY_WARNING],
        events: ["step", "warning", "step", "ended"],
      }),
      reason: "unexpected gap step",
    },
    {
      name: "additional step after a click",
      engine: "chromium",
      clickCount: 1,
      observation: () => oracleObservation("chromium", [oracleClickStep("click", 1), oracleFillStep("fill")], {
        events: ["step", "step", "step", "ended"],
      }),
      reason: "wrong raw step count",
    },
    {
      name: "duplicate delivery warnings",
      engine: "chromium",
      clickCount: 1,
      observation: () => oracleObservation("chromium", [oracleGapStep("gap")], {
        warnings: [DELIVERY_WARNING, DELIVERY_WARNING],
        events: ["step", "warning", "warning", "step", "ended"],
      }),
      reason: "wrong delivery warning",
    },
    {
      name: "wrong delivery warning",
      engine: "chromium",
      clickCount: 1,
      observation: () => oracleObservation("chromium", [oracleGapStep("gap")], {
        warnings: ["wrong warning"],
        events: ["step", "warning", "step", "ended"],
      }),
      reason: "wrong delivery warning",
    },
    {
      name: "warning on a delivered click",
      engine: "chromium",
      clickCount: 1,
      observation: () => oracleObservation("chromium", [oracleClickStep("click", 1)], {
        warnings: [DELIVERY_WARNING],
        events: ["step", "step", "warning", "ended"],
      }),
      reason: "warning emitted for click",
    },
    {
      name: "duplicate end events",
      engine: "chromium",
      clickCount: 1,
      observation: () => oracleObservation("chromium", [oracleClickStep("click", 1)], {
        events: ["step", "step", "ended", "ended"],
      }),
      reason: "wrong end event count",
    },
    {
      name: "delivery after ended",
      engine: "chromium",
      clickCount: 1,
      observation: () => oracleObservation("chromium", [oracleClickStep("click", 1)], {
        events: ["step", "step", "ended", "step"],
      }),
      reason: "ended is not last",
    },
    {
      name: "wrong ended count",
      engine: "chromium",
      clickCount: 1,
      observation: () => oracleObservation("chromium", [oracleClickStep("click", 1)], {
        events: ["step", "step", "ended"],
        endedCount: 0,
      }),
      reason: "wrong ended count",
    },
    {
      name: "double click shape for a single-click trial",
      engine: "chromium",
      clickCount: 1,
      observation: () => oracleObservation("chromium", [oracleClickStep("click", 2)], {
        events: ["step", "step", "ended"],
      }),
      reason: "wrong click step",
    },
    {
      name: "partial double click",
      engine: "chromium",
      clickCount: 2,
      observation: () => oracleObservation("chromium", [oracleClickStep("click", 1)], {
        events: ["step", "step", "ended"],
      }),
      reason: "wrong click step",
    },
  ]

  for (const rejected of rejectedCases) {
    it(`rejects ${rejected.name}`, () => {
      const observation = rejected.observation()
      expect(rejectedMessage(rejected.engine, rejected.clickCount, observation)).toBe(
        oracleMessage(rejected.reason, observation.steps),
      )
    })
  }

  const navigateRejectedCases: readonly {
    readonly name: string
    readonly engine: Engine
    readonly observation: () => OracleObservation
    readonly reason: string
  }[] = [
    {
      name: "navigate plus delivery gap",
      engine: "chromium",
      observation: () =>
        oracleObservation("chromium", [oracleNavigateSecondStep("second"), oracleGapStep("gap")], {
          warnings: [DELIVERY_WARNING],
          events: ["step", "step", "warning", "step", "ended"],
        }),
      reason: "wrong raw step count",
    },
    {
      name: "wrong navigate url",
      engine: "firefox",
      observation: () =>
        oracleObservation("firefox", [oracleNavigateSecondStep("second", `${base}/other`)], {
          events: ["step", "ended"],
        }),
      reason: "wrong navigate step",
    },
    {
      name: "duplicate navigate outputs",
      engine: "chromium",
      observation: () =>
        oracleObservation("chromium", [oracleNavigateSecondStep("second1"), oracleNavigateSecondStep("second2")], {
          events: ["step", "step", "step", "ended"],
        }),
      reason: "wrong raw step count",
    },
    {
      name: "missing navigate and loss gap",
      engine: "firefox",
      observation: () => oracleObservation("firefox", [], { events: ["ended"] }),
      reason: "wrong raw step count",
    },
  ]

  function rejectedNavigateMessage(engine: Engine, observation: OracleObservation): string {
    let message = ""
    try {
      judgeOracle(engine, { kind: "navigate" }, observation)
    } catch (error) {
      message = error instanceof Error ? error.message : String(error)
    }
    expectDiagnosticOnly(message)
    return message
  }

  for (const rejected of navigateRejectedCases) {
    it(`rejects ${rejected.name}`, () => {
      const observation = rejected.observation()
      expect(rejectedNavigateMessage(rejected.engine, observation)).toBe(
        oracleMessage(rejected.reason, observation.steps),
      )
    })
  }
})

describe("pageCloseUnflushed", () => {
  it("is false for equal sequence numbers and for an action after the risk", () => {
    expect(pageCloseUnflushed({ lastRiskSeq: 1, lastActionSeq: 1, lastRiskAt: 1_000, closeAt: 1_100 })).toBe(false)
    expect(pageCloseUnflushed({ lastRiskSeq: 1, lastActionSeq: 2, lastRiskAt: 1_000, closeAt: 1_100 })).toBe(false)
  })

  it("is true when a risky input arrived after the last action within the window", () => {
    expect(pageCloseUnflushed({ lastRiskSeq: 2, lastActionSeq: 1, lastRiskAt: 1_000, closeAt: 1_100 })).toBe(true)
  })

  it("ends at the 1_000 ms boundary and is false at 1_001 ms", () => {
    expect(pageCloseUnflushed({ lastRiskSeq: 2, lastActionSeq: 1, lastRiskAt: 1_000, closeAt: 2_000 })).toBe(true)
    expect(pageCloseUnflushed({ lastRiskSeq: 2, lastActionSeq: 1, lastRiskAt: 1_000, closeAt: 2_001 })).toBe(false)
  })

  it("is false when no risky input was ever seen", () => {
    expect(pageCloseUnflushed({ lastRiskSeq: 0, lastActionSeq: 0, lastRiskAt: null, closeAt: 5_000 })).toBe(false)
    expect(pageCloseUnflushed({ lastRiskSeq: 2, lastActionSeq: 1, lastRiskAt: null, closeAt: 1_100 })).toBe(false)
  })

  it("is false when the risk came before the latest action", () => {
    expect(pageCloseUnflushed({ lastRiskSeq: 1, lastActionSeq: 2, lastRiskAt: 1_000, closeAt: 1_000 })).toBe(false)
  })
})
