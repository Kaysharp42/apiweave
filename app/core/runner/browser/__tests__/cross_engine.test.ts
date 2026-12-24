import fs from "node:fs"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { EXIT_PASSED } from "../../../cli/cli"
import { startFixtureServer, type FixtureServer } from "./support/fixture_server"
import { FIXTURES, type Fixture } from "./support/fixtures"
import { judge, recordFixture, replayCli, serialize } from "./support/loop"

const FORCED_FIREFOX = process.env["APIWEAVE_TEST_BROWSER"] === "firefox"

describe.skipIf(!FORCED_FIREFOX)("record in one engine, replay in the other", () => {
  let server: FixtureServer
  let fixture: Fixture

  beforeAll(async () => {
    server = await startFixtureServer()
    const row = FIXTURES.find((candidate) => candidate.name === "rowA02")
    if (row === undefined) throw new Error("rowA02 fixture is missing")
    fixture = row
  })

  afterAll(async () => {
    await server.close()
  })

  it.each([
    ["chromium", "firefox"],
    ["firefox", "chromium"],
  ] as const)("records in %s and replays in %s", async (recorded, replayed) => {
    const { configs: steps } = await recordFixture(recorded, server, fixture)
    const { file, dir } = serialize(steps)
    try {
      server.reset()
      server.serve(fixture.path, fixture.html)
      const result = await replayCli(file, replayed)
      expect(result.code).toBe(EXIT_PASSED)
      expect(judge(server, fixture)).toEqual({ ok: true, reason: "" })
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }, 90_000)
})
