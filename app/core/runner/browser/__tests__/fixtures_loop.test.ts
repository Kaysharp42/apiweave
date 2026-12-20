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
      workflow = serialize(configs)
    }, BROWSER_TEST_TIMEOUT_MS)

    afterAll(() => {
      if (workflow !== undefined) fs.rmSync(workflow.dir, { recursive: true, force: true })
    })

    it(
      `${fixture.name} replays to the expected server state`,
      async () => {
        if (workflow === undefined) throw new Error("fixture workflow was not serialized")
        if (engine === "chromium") {
          const result = await replayCli(workflow.file, channel!)
          expect(result.code).toBe(EXIT_PASSED)
        } else {
          await performFirefox(server, configs)
        }
        expect(judge(server, fixture)).toEqual({ ok: true, reason: "" })
      },
      BROWSER_TEST_TIMEOUT_MS,
    )

    it(
      `${fixture.name} negative control: ignored action is caught`,
      async () => {
        if (workflow === undefined) throw new Error("fixture workflow was not serialized")
        server.ignore(true)
        try {
          if (engine === "chromium") {
            const result = await replayCli(workflow.file, channel!)
            expect(result.code).toBe(EXIT_PASSED)
          } else {
            await performFirefox(server, configs)
          }
        } finally {
          server.ignore(false)
        }
        expect(server.ignored()).toBeGreaterThan(0)
        const verdict = judge(server, fixture)
        expect(verdict.ok).toBe(false)
        expect(verdict.reason).toContain(`missing write POST ${fixture.expected[0]?.path ?? ""}`)
        expect(() => expectServerState(server, fixture)).toThrow(verdict.reason)
      },
      BROWSER_TEST_TIMEOUT_MS,
    )
  })
})
