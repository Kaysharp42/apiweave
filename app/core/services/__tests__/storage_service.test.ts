import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { FOOTAGE_MIME } from "@shared/browser/footage_file"
import { DEFAULT_STORAGE_SETTINGS } from "@shared/constants/storageLimits"
import type { StorageSettings } from "@shared/types/StorageSettings"
import { initDatabase, type InitializedDatabase } from "../../db"
import { readDatabaseUsage } from "../../db/usage"
import { logFileName } from "../../logging/daily_files"
import {
  RunArtifactRepository,
  RunRepository,
  RunRetentionRepository,
  StorageSettingsRepository,
  WorkflowRepository,
  WorkspaceRepository,
} from "../../repositories"
import { StorageService } from "../storage_service"

const daysAgo = (days: number): string => new Date(Date.now() - days * 86_400_000).toISOString()
const limits = (over: Partial<StorageSettings>): StorageSettings => ({ ...DEFAULT_STORAGE_SETTINGS, ...over })

describe("StorageService", () => {
  let dir: string
  let db: InitializedDatabase
  let runs: RunRepository
  let artifacts: RunArtifactRepository
  let settings: StorageSettingsRepository
  let storage: StorageService
  let ids: { workspaceId: string; workflowId: string }

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-storage-"))
    db = initDatabase({ userDataPath: dir })
    const workspaceId = new WorkspaceRepository(db.kvStore).create({ name: "W", slug: "w" }).workspaceId
    const workflowId = new WorkflowRepository(db.kvStore).create({ workspaceId, name: "F" }).workflowId
    ids = { workspaceId, workflowId }
    settings = new StorageSettingsRepository(db.kvStore)
    // Seeding must not prune: the tests apply limits through the service.
    runs = new RunRepository(db.kvStore, () => limits({ passedScreenshotRuns: null }))
    artifacts = new RunArtifactRepository(db.kvStore)
    storage = new StorageService({
      settings,
      retention: new RunRetentionRepository(db.kvStore),
      database: db.database,
      databasePath: db.databasePath,
      logsDirectory: path.join(dir, "logs"),
      setLogRetention: vi.fn(),
      readDatabaseUsage: async () => readDatabaseUsage(db.database),
      onRunsDeleted: vi.fn(),
      log: vi.fn(),
    })
  })

  afterEach(() => {
    storage.dispose()
    db.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  /** A run created `age` days ago with one screenshot per step status. */
  function seed(age: number, { live = false, groupId, steps = ["passed"] as ("passed" | "failed")[], resumeFromRunId }: {
    live?: boolean
    groupId?: string
    steps?: ("passed" | "failed")[]
    resumeFromRunId?: string
  } = {}): { runId: string; shots: string[] } {
    const { runId } = runs.create({
      ...ids,
      ...(groupId === undefined ? {} : { iteration: { groupId, index: 0, count: 2, row: {} } }),
      ...(resumeFromRunId === undefined ? {} : { resumeFromRunId }),
    })
    db.database.prepare("UPDATE runs SET createdAt = ? WHERE id = ?").run(daysAgo(age), runId)
    const shots = steps.map((status, index) => {
      const nodeId = `n${index}`
      const shot = artifacts.save({ runId, nodeId, kind: "screenshot", mime: "image/jpeg", body: Buffer.alloc(5000) })
      runs.upsertNodeResult(runId, { nodeId, status, duration: 1, browser: { action: "click", screenshotArtifactId: shot } })
      return shot
    })
    if (!live) runs.updateStatus(runId, "completed")
    return { runId, shots }
  }

  const kept = (run: { runId: string }): boolean => runs.getStatus(run.runId) !== undefined

  it("deletes runs past either run limit, never a live run or part of a live group by age", async () => {
    const liveOld = seed(60, { live: true })
    const groupDone = seed(40, { groupId: "g" })
    const groupLive = seed(40, { groupId: "g", live: true })
    const old = seed(20)
    const recent = Array.from({ length: 11 }, (_, index) => seed(index / 100))

    const preview = await storage.preview(limits({ runsPerWorkflow: 100, runMaxAgeDays: 14 }))
    expect(preview.runs).toBe(1)
    await storage.saveSettings(limits({ runsPerWorkflow: 100, runMaxAgeDays: 14 }))
    expect([old, groupDone, groupLive, liveOld].map(kept)).toEqual([false, true, true, true])
    expect(recent.every(kept)).toBe(true)

    // Newest 10 groups: the 11th single, and the finished half of the live group, fall outside.
    expect((await storage.preview(limits({ runsPerWorkflow: 10 }))).runs).toBe(2)
    await storage.saveSettings(limits({ runsPerWorkflow: 10 }))
    expect([recent[10]!, groupDone, groupLive, liveOld].map(kept)).toEqual([false, false, true, true])
    expect(recent.slice(0, 10).every(kept)).toBe(true)
  })

  it("removes old passed-step screenshots only, keeping failed steps' and those a kept rerun shows", async () => {
    const shown = seed(9)
    const old = seed(8, { steps: ["passed", "failed"] })
    for (let index = 0; index < 4; index += 1) seed(5 - index)
    const rerun = seed(0, { steps: [], resumeFromRunId: shown.runId })
    runs.upsertNodeResult(rerun.runId, {
      nodeId: "n0",
      status: "passed",
      duration: 1,
      browser: { action: "click", screenshotArtifactId: shown.shots[0]! },
    })

    const preview = await storage.preview(limits({ passedScreenshotRuns: 5 }))
    expect(preview.screenshots).toBe(1)
    await storage.saveSettings(limits({ passedScreenshotRuns: 5 }))

    expect(artifacts.get(old.shots[0]!)).toBeUndefined()
    expect(artifacts.get(old.shots[1]!)).toBeDefined()
    expect(artifacts.get(shown.shots[0]!)).toBeDefined()
    expect(runs.hasArtifact(old.shots[0]!)).toBe(false)
    expect(kept(old)).toBe(true)
  })

  it("keeps moving pictures of the last run and the last passing one only, and none once switched off", async () => {
    const film = (age: number, status: "completed" | "failed"): { runId: string; shots: string[]; footage: string } => {
      const run = seed(age, { live: true })
      const footage = artifacts.save({ runId: run.runId, nodeId: "n0", kind: "footage", mime: FOOTAGE_MIME, body: Buffer.alloc(9000) })
      runs.updateStatus(run.runId, status)
      return { ...run, footage }
    }
    const has = (id: string): boolean => artifacts.get(id) !== undefined
    const oldPass = film(4, "completed")
    const pass = film(3, "completed")
    const oldFail = film(2, "failed")
    const fail = film(1, "failed")
    // Finishing a run already applies the rule, screenshots untouched.
    expect([oldPass, pass, oldFail, fail].map(({ footage }) => has(footage))).toEqual([false, true, false, true])
    expect([oldPass, pass, oldFail, fail].every(({ shots }) => has(shots[0]!))).toBe(true)
    await expect(storage.usage()).resolves.toMatchObject({ screenshots: { count: 4 }, footage: { count: 2, bytes: 18_000 } })

    const newPass = film(0, "completed")
    expect([pass, fail, newPass].map(({ footage }) => has(footage))).toEqual([false, false, true])

    const off = limits({ keepFootage: false })
    await expect(storage.preview(off)).resolves.toMatchObject({ screenshots: 0, footage: 1 })
    await storage.saveSettings(off)
    expect([has(newPass.footage), has(newPass.shots[0]!)]).toEqual([false, true])
  })

  it("purges one kind at a time and leaves live runs and today's log", async () => {
    const done = seed(1)
    const live = seed(1, { live: true })
    const backups = path.join(dir, "backups")
    const logs = path.join(dir, "logs")
    fs.mkdirSync(backups)
    fs.mkdirSync(logs)
    const stamp = (age: number): string => daysAgo(age).replace(/[:.]/g, "-")
    fs.writeFileSync(path.join(backups, `apiweave-${stamp(20)}-v1.db`), "old")
    fs.writeFileSync(path.join(backups, `apiweave-${stamp(1)}-v1.db`), "new")
    fs.writeFileSync(path.join(logs, logFileName(new Date())), "today")
    fs.writeFileSync(path.join(logs, logFileName(new Date(Date.now() - 5 * 86_400_000))), "old")

    // The default 14 days takes the old backup and leaves the recent one.
    await storage.saveSettings(DEFAULT_STORAGE_SETTINGS)
    expect(fs.readdirSync(backups)).toHaveLength(1)

    await expect(storage.usage()).resolves.toMatchObject({
      runs: { count: 1 },
      screenshots: { count: 1, bytes: expect.any(Number) },
      backups: { count: 1, bytes: 3 },
      logs: { count: 1, bytes: 3 },
    })

    await expect(storage.purge("screenshots")).resolves.toEqual({ deleted: 1 })
    expect([kept(done), artifacts.get(live.shots[0]!) !== undefined]).toEqual([true, true])
    await expect(storage.purge("runs")).resolves.toEqual({ deleted: 1 })
    expect([kept(done), kept(live), fs.readdirSync(backups).length, fs.readdirSync(logs).length]).toEqual([false, true, 1, 2])
    await expect(storage.purge("backups")).resolves.toEqual({ deleted: 1 })
    expect(fs.readdirSync(logs)).toHaveLength(2)
    await expect(storage.purge("logs")).resolves.toEqual({ deleted: 1 })
    expect(fs.readdirSync(logs)).toEqual([logFileName(new Date())])
  })

  it("rejects a value the page does not offer, and reads a bad stored one as the default", async () => {
    await expect(storage.saveSettings(limits({ runsPerWorkflow: 7 }))).rejects.toThrow("runsPerWorkflow")
    db.database.prepare("INSERT INTO app_settings (key, value) VALUES ('storage.logMaxAgeDays', '999')").run()
    expect(settings.read()).toEqual(DEFAULT_STORAGE_SETTINGS)
  })
})
