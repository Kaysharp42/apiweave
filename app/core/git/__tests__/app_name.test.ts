import { renameSync } from "node:fs"
import { afterEach, describe, expect, it } from "vitest"
import { setAppName } from "@shared/utils/appName"
import { RecordingConverter } from "../../runner/browser/recorded"
import { openHarness } from "./git_sync_harness"
import { makeBareRemote } from "./git_test_utils"

afterEach(() => setAppName(undefined))

// The modules are loaded by the imports above, before the name is set, as a host loads them.
describe("a name set after the modules were loaded", () => {
  it("is said by a recording's note and by a refused branch call", async () => {
    setAppName("Zed")

    const [note] = new RecordingConverter({ env: {}, secrets: {} }, () => "step-1").deliveryUnproven().warnings
    expect(note).toContain("before Zed could confirm")

    const harness = openHarness()
    const { workspaceId, db } = harness
    await harness.sync.track(workspaceId)
    const remote = makeBareRemote(harness.sandbox)
    await harness.sync.connectRemote(workspaceId, remote.url)
    // A workspace tracked before branches, whose remote is out of reach, knows no main one.
    db.kvStore.set("UPDATE workspace_git SET base_branch = NULL WHERE workspace_id = ?", [workspaceId])
    renameSync(remote.dir, `${remote.dir}-away`)

    const refused = await harness.sync.deleteBranch(workspaceId, "main")
    expect(refused).toMatchObject({ ok: false, message: expect.stringContaining("Zed has not yet been able") })
  })
})
