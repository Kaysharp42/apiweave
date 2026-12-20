import fs from "node:fs"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import type { BrowserChannel } from "@shared/types/BrowserChannel"
import type { BrowserNodeData } from "@shared/types/BrowserNodeData"
import { EXIT_PASSED } from "../../../cli/cli"
import { BROWSER_SEARCH_TIMEOUT_MS, BROWSER_TEST_TIMEOUT_MS, findTestBrowser } from "../../__tests__/browser_test_channel"
import { FIXTURES, type Fixture } from "./support/fixtures"
import { startFixtureServer, type FixtureServer } from "./support/fixture_server"
import {
  expectServerState,
  judge,
  performFirefox,
  recordFixture,
  replayCli,
  serialize,
  type Engine,
  type SerializedWorkflow,
} from "./support/loop"

const FIREFOX = process.env["APIWEAVE_TEST_FIREFOX"] === "1"
const ENGINES: readonly Engine[] = FIREFOX ? ["chromium", "firefox"] : ["chromium"]
const REPLAY_ORDER = ["A03", "A01", "A02"] as const

async function replayFixture(
  engine: Engine,
  server: FixtureServer,
  file: string,
  configs: readonly BrowserNodeData[],
  channel: BrowserChannel | undefined,
): Promise<void> {
  if (engine === "chromium") {
    const result = await replayCli(file, channel!)
    expect(result.code).toBe(EXIT_PASSED)
    return
  }
  await performFirefox(server, configs)
}

function expectMissingWrite(server: FixtureServer, fixture: Fixture): void {
  const verdict = judge(server, fixture)
  expect(verdict.ok).toBe(false)
  expect(verdict.reason).toContain(`missing write POST ${fixture.expected[0]?.path ?? ""}`)
  expect(() => expectServerState(server, fixture)).toThrow(verdict.reason)
}

describe.each(ENGINES)("%s fixture loop", (engine) => {
  let channel: BrowserChannel | undefined
  let server: FixtureServer

  beforeAll(async () => {
    server = await startFixtureServer()
    if (engine === "chromium") channel = await findTestBrowser()
  }, BROWSER_SEARCH_TIMEOUT_MS)

  afterAll(async () => {
    await server.close()
  })

  beforeEach(({ skip }) => {
    if (engine === "chromium" && channel === undefined) skip()
    server.reset()
    server.setOrder(REPLAY_ORDER)
  })

  describe.each(FIXTURES)("$name", (fixture: Fixture) => {
    let configs: BrowserNodeData[] = []
    let workflow: SerializedWorkflow | undefined

    beforeAll(async () => {
      if (engine === "chromium" && channel === undefined) return
      configs = await recordFixture(engine, server, fixture, channel)
      expectServerState(server, fixture)
      workflow = serialize(configs)
    }, BROWSER_TEST_TIMEOUT_MS)

    afterAll(() => {
      if (workflow !== undefined) fs.rmSync(workflow.dir, { recursive: true, force: true })
    })

    it(
      `${fixture.name} records the expected needs-review steps`,
      () => {
        if (workflow === undefined) throw new Error("fixture workflow was not serialized")
        const reasons = configs.flatMap((config) => (config.action === "needs-review" ? [config.reason] : []))
        expect(reasons).toEqual(fixture.expectedNeedsReview ?? [])
      },
      BROWSER_TEST_TIMEOUT_MS,
    )

    const expectedGaps = fixture.expectedNeedsReview ?? []
    if (!(engine === "firefox" && expectedGaps.length > 0)) {
      it(
        `${fixture.name} replays to the expected server state`,
        async () => {
          if (workflow === undefined) throw new Error("fixture workflow was not serialized")
          if (engine === "chromium") {
            const started = Date.now()
            const result = await replayCli(workflow.file, channel!)
            expect(result.code).toBe(fixture.expectedExitCode ?? EXIT_PASSED)
            if (expectedGaps.length > 0) {
              // The preflight refuses the gap before a browser launches or the page gets a write.
              expect(Date.now() - started).toBeLessThan(8_000)
              expect(server.writes()).toEqual([])
              return
            }
          } else {
            await performFirefox(server, configs)
          }
          expect(judge(server, fixture)).toEqual({ ok: true, reason: "" })
        },
        BROWSER_TEST_TIMEOUT_MS,
      )
    }

    it(
      `${fixture.name} negative control: ignored action is caught`,
      async () => {
        if (workflow === undefined) throw new Error("fixture workflow was not serialized")
        if (expectedGaps.length > 0) {
          // Without the gap step the remaining steps pass but never produce the expected write.
          const withoutGaps = configs.filter((config) => config.action !== "needs-review")
          const stripped = serialize(withoutGaps)
          try {
            await replayFixture(engine, server, stripped.file, withoutGaps, channel)
          } finally {
            fs.rmSync(stripped.dir, { recursive: true, force: true })
          }
          if (fixture.name === "selectNone") {
            expect(server.writes()).toEqual([{ path: "/selected", row: null, body: ["a", "b"] }])
            expect(judge(server, fixture)).toEqual({
              ok: false,
              reason: "missing write POST /selected []",
            })
          }
          expectMissingWrite(server, fixture)
          return
        }
        server.ignore(true)
        try {
          await replayFixture(engine, server, workflow.file, configs, channel)
        } finally {
          server.ignore(false)
        }
        expect(server.ignored()).toBeGreaterThan(0)
        expectMissingWrite(server, fixture)
      },
      BROWSER_TEST_TIMEOUT_MS,
    )
  })
})
