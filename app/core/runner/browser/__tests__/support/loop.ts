import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { firefox, type Page } from "playwright-core"
import { expect, vi } from "vitest"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import type { BrowserNodeData } from "@shared/types/BrowserNodeData"
import type { RecordedBrowserStep } from "@shared/types/RecordedBrowserStep"
import { BrowserNodeDataSchema } from "@shared/zod-schemas/BrowserNodeDataSchema"
import { WorkflowSchema } from "@shared/zod-schemas/WorkflowSchema"
import { runCli } from "../../../../cli/cli"
import { BrowserRecording } from "../../recording"
import { PAGE_VIEWPORT } from "../../session"
import { DEFAULT_NAVIGATE_TIMEOUT_MS, DEFAULT_STEP_TIMEOUT_MS, perform, type BrowserStepContext } from "../../step"
import type { Fixture } from "./fixtures"
import type { FixtureServer, Write } from "./fixture_server"
import { waitForRecordingMode } from "./recording_mode"

export type Engine = "chromium" | "firefox"

export interface SerializedWorkflow {
  readonly file: string
  readonly dir: string
}

const WAIT_MS = 5_000

export async function recordFixture(
  engine: Engine,
  server: FixtureServer,
  fixture: Fixture,
  channel: BrowserChannel | undefined,
): Promise<BrowserNodeData[]> {
  server.reset()
  server.serve(fixture.path, fixture.html)
  const url = `${server.base}${fixture.path}`
  const received = new Map<string, RecordedBrowserStep>()
  let next = 0
  const options = {
    values: { env: {}, secrets: {} },
    takenSecretNames: new Set<string>(),
    newStepId: () => `fixture-${engine}-${fixture.name}-${++next}`,
    listener: {
      step: (step: RecordedBrowserStep) => {
        received.set(step.stepId, step)
      },
      warning: () => undefined,
      ended: () => undefined,
    },
    throttleMs: 20,
  }
  let recording: BrowserRecording
  let page: Page
  if (engine === "chromium") {
    if (channel === undefined) throw new Error("Chromium is required")
    recording = await BrowserRecording.start({ launch: { headless: true, channel }, startUrl: url, ...options })
    const opened = recording.page
    if (opened === null) throw new Error("BrowserRecording started without a page")
    page = opened
  } else {
    const browser = await firefox.launch({ headless: true })
    try {
      const context = await browser.newContext({ viewport: PAGE_VIEWPORT })
      page = await context.newPage()
      await page.goto(url, { waitUntil: "load" })
      recording = await BrowserRecording.attach(page, options)
    } catch (error) {
      await browser.close().catch(() => undefined)
      throw error
    }
  }
  const actionSteps = (): number => [...received.values()].filter((step) => step.config.action !== "navigate").length
  try {
    await waitForRecordingMode(page, WAIT_MS)
    await fixture.drive(page)
    await vi.waitFor(
      () => {
        if (actionSteps() < fixture.steps) {
          throw new Error(`waiting for ${fixture.steps} recorded action steps, have ${actionSteps()}`)
        }
      },
      { timeout: WAIT_MS },
    )
  } finally {
    await recording.stop()
  }
  const configs = [...received.values()].map((step) => step.config)
  if (!configs.some((config) => config.action === "navigate")) {
    configs.unshift({ action: "navigate", url })
  }
  return configs
}

export function serialize(steps: readonly BrowserNodeData[]): SerializedWorkflow {
  const configs = steps.map((config) => {
    const parsed = BrowserNodeDataSchema.parse(JSON.parse(JSON.stringify(config)) as unknown)
    expect(parsed).toEqual(config)
    return parsed
  })
  const nodes = [
    { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
    ...configs.map((config, index) => ({
      nodeId: `b${index + 1}`,
      type: "browser",
      label: `${config.action} ${index + 1}`,
      position: { x: 0, y: 0 },
      config,
    })),
    { nodeId: "end", type: "end", position: { x: 0, y: 0 } },
  ]
  const now = new Date().toISOString()
  const workflow = {
    workflowId: "wf_fixture",
    workspaceId: "ws_fixture",
    name: "Fixture",
    description: "",
    nodes,
    edges: nodes.slice(1).map((next, index) => ({ edgeId: `e${index}`, source: nodes[index]!.nodeId, target: next.nodeId })),
    variables: {},
    tags: [],
    selectedEnvironmentId: null,
    rev: 0,
    createdAt: now,
    updatedAt: now,
  }
  const parsedWorkflow = WorkflowSchema.parse(workflow)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-fixture-"))
  try {
    const file = path.join(dir, "wf.json")
    fs.writeFileSync(file, JSON.stringify({ workflow: parsedWorkflow }))
    return { file, dir }
  } catch (error) {
    fs.rmSync(dir, { recursive: true, force: true })
    throw error
  }
}

export async function replayCli(file: string, channel: BrowserChannel): Promise<{ code: number; stdout: string }> {
  let stdout = ""
  const stderr = { write: () => undefined }
  const code = await runCli(["run", file, "--browser", channel], {
    cwd: path.dirname(file),
    env: {},
    stdout: { write: (text: string) => (stdout += text) },
    stderr,
  })
  return { code, stdout }
}

function replayContext(): BrowserStepContext {
  return {
    resolve: (text) => text,
    assertHostAllowed: () => undefined,
    maskValue: () => undefined,
    mask: (text) => text,
    regexTest: async (pattern, text) => new RegExp(pattern).test(text),
    setVariable: () => undefined,
  }
}

export async function performFirefox(server: FixtureServer, configs: readonly BrowserNodeData[]): Promise<void> {
  const browser = await firefox.launch({ headless: true })
  try {
    const context = await browser.newContext({ viewport: PAGE_VIEWPORT })
    try {
      const page = await context.newPage()
      for (const config of configs) {
        const timeout = config.timeoutMs ?? (config.action === "navigate" ? DEFAULT_NAVIGATE_TIMEOUT_MS : DEFAULT_STEP_TIMEOUT_MS)
        try {
          await perform(page, config, replayContext(), timeout)
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          throw new Error(`Firefox replay against ${server.base} failed at ${config.action}: ${message}`)
        }
      }
    } finally {
      await context.close()
    }
  } finally {
    await browser.close().catch(() => undefined)
  }
}

function writeLabel(write: Write): string {
  const body = write.body === null ? "" : ` ${JSON.stringify(write.body)}`
  return `POST ${write.path}${body}`
}

function sameWrite(left: Write, right: Write): boolean {
  return left.path === right.path && left.row === right.row && JSON.stringify(left.body) === JSON.stringify(right.body)
}

export function judge(server: FixtureServer, fixture: Fixture): { ok: boolean; reason: string } {
  const actual = server.writes()
  const expected = fixture.expected
  const remaining = [...actual]
  const missing: Write[] = []
  for (const want of expected) {
    const index = remaining.findIndex((got) => sameWrite(got, want))
    if (index < 0) missing.push(want)
    else remaining.splice(index, 1)
  }
  if (missing.length === 0 && remaining.length === 0) {
    const inOrder = actual.length === expected.length && expected.every((want, index) => sameWrite(actual[index]!, want))
    if (inOrder) return { ok: true, reason: "" }
    return { ok: false, reason: "the server received the expected writes in a different order" }
  }
  const parts: string[] = []
  if (missing.length > 0) parts.push(`missing write ${missing.map(writeLabel).join(", ")}`)
  if (remaining.length > 0) parts.push(`unexpected write ${remaining.map(writeLabel).join(", ")}`)
  if (actual.length === 0) parts.push("the server recorded no writes")
  return { ok: false, reason: parts.join("; ") }
}

export function expectServerState(server: FixtureServer, fixture: Fixture): void {
  const { ok, reason } = judge(server, fixture)
  if (!ok) throw new Error(reason)
}
