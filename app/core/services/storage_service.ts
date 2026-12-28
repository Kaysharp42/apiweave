import fs from "node:fs"
import path from "node:path"
import type { StorageDataKind } from "@shared/types/StorageDataKind"
import type { StorageSettings } from "@shared/types/StorageSettings"
import type { StorageUsage } from "@shared/types/StorageUsage"
import { STORAGE_LIMIT_CHOICES } from "@shared/constants/storageLimits"
import type { Database } from "../db"
import {
  cleanUpDatabase,
  deleteExpiredBackups,
  expiredBackups,
  listBackups,
  releaseFreePages,
  unusedBytes,
} from "../db/maintenance"
import type { DatabaseUsage } from "../db/usage"
import { ValidationError } from "../ipc/errors"
import { isExpiredLogFile, logFileStamp, parseLogFileName } from "../logging/daily_files"
import type { RunRetentionRepository, StorageSettingsRepository } from "../repositories"
import { appName } from "@shared/utils/appName"

export interface StorageServiceDeps {
  readonly settings: StorageSettingsRepository
  readonly retention: RunRetentionRepository
  readonly database: Database
  readonly databasePath: string
  readonly logsDirectory: string
  readonly setLogRetention: (days: number) => void
  /** Measures the database off the main thread. */
  readonly readDatabaseUsage: () => Promise<DatabaseUsage>
  /** Runs were deleted: open pages should read them again. */
  readonly onRunsDeleted: () => void
  readonly log: (message: string) => void
}

const RUN_BATCH = 10
const ARTIFACT_BATCH = 100
const STARTUP_DELAY_MS = 10_000
const DAY_MS = 24 * 60 * 60 * 1000
const KINDS: readonly StorageDataKind[] = ["runs", "screenshots", "footage", "backups", "logs"]

/**
 * Settings › Storage: the limits, what takes up space, and deleting it. Large
 * deletes go in small batches with the event loop between them, and one
 * operation runs at a time. After {@link dispose} nothing touches the database.
 */
export class StorageService {
  private queue: Promise<unknown> = Promise.resolve()
  private timers: NodeJS.Timeout[] = []
  private closed = false

  public constructor(private readonly deps: StorageServiceDeps) {}

  /** Apply the saved log limit now, and every limit shortly after launch and then daily. */
  public start(): void {
    this.deps.setLogRetention(this.getSettings().logMaxAgeDays)
    const apply = (): void => {
      this.exclusive(() => this.applyLimits()).catch((error: unknown) => {
        if (!this.closed) this.deps.log(`could not apply storage limits: ${String(error)}`)
      })
    }
    this.timers = [setTimeout(apply, STARTUP_DELAY_MS), setInterval(apply, DAY_MS)]
    for (const timer of this.timers) timer.unref()
  }

  public dispose(): void {
    this.closed = true
    for (const timer of this.timers) clearTimeout(timer)
  }

  public getSettings(): StorageSettings {
    return this.deps.settings.read()
  }

  public async saveSettings(input: unknown): Promise<StorageSettings> {
    const settings = parseSettings(input)
    return this.exclusive(async () => {
      this.deps.settings.write(settings)
      this.deps.setLogRetention(settings.logMaxAgeDays)
      await this.applyLimits()
      return settings
    })
  }

  public usage(): Promise<StorageUsage> {
    // Queued: a reader open during a purge would hold up its checkpoint.
    return this.exclusive(async () => {
      const database = await this.deps.readDatabaseUsage()
      const backups = listBackups(this.deps.databasePath)
      const logs = this.logFiles((day) => logFileStamp(day) !== logFileStamp(new Date()))
      return {
        ...database,
        backups: { count: backups.length, bytes: sum(backups.map((backup) => backup.bytes)) },
        logs: { count: logs.length, bytes: sum(logs.map((file) => fs.statSync(file).size)) },
      }
    })
  }

  /** What saving `input` would delete now, by the same selections the deletes use. */
  public async preview(input: unknown): Promise<Record<StorageDataKind, number>> {
    const settings = parseSettings(input)
    const { retention } = this.deps
    let runs = 0
    let screenshots = 0
    let footage = 0
    for (const workflowId of retention.workflowIds()) {
      runs += retention.expiredRunIds(workflowId, settings).length
      screenshots += retention.countExpiredScreenshots(workflowId, settings)
      footage += retention.oldFootageIds(workflowId, settings).length
      await this.yield()
    }
    const now = new Date()
    return {
      runs,
      screenshots,
      footage,
      backups: expiredBackups(this.deps.databasePath, settings.backupMaxAgeDays).length,
      logs: this.logFiles((_day, name) => isExpiredLogFile(name, now, settings.logMaxAgeDays)).length,
    }
  }

  public async purge(input: unknown): Promise<{ deleted: number }> {
    const kind = KINDS.find((candidate) => candidate === input)
    if (kind === undefined) throw new ValidationError(`unknown kind of data: ${String(input)}`)
    return this.exclusive(async () => {
      const { retention, databasePath } = this.deps
      if (kind === "backups") {
        const backups = listBackups(databasePath)
        for (const { file } of backups) fs.rmSync(file, { force: true })
        return { deleted: backups.length }
      }
      if (kind === "logs") {
        const logs = this.logFiles((day) => logFileStamp(day) !== logFileStamp(new Date()))
        for (const file of logs) fs.rmSync(file, { force: true })
        return { deleted: logs.length }
      }
      const deleted =
        kind === "runs"
          ? await this.inBatches(retention.finishedRunIds(), RUN_BATCH, (ids) => retention.deleteRuns(ids))
          : await this.inBatches(
              retention.finishedArtifactIds(kind === "footage" ? "footage" : "screenshot"),
              ARTIFACT_BATCH,
              (ids) => retention.deleteArtifacts(ids),
            )
      if (kind === "runs" && deleted > 0) this.deps.onRunsDeleted()
      await this.returnSpace()
      return { deleted }
    })
  }

  public compact(): Promise<{ freedBytes: number }> {
    return this.exclusive(async () => {
      const before = unusedBytes(this.deps.database)
      await this.returnSpace()
      return { freedBytes: before - unusedBytes(this.deps.database) }
    })
  }

  private async applyLimits(): Promise<void> {
    const { retention, databasePath, log } = this.deps
    const settings = this.getSettings()
    deleteExpiredBackups(databasePath, () => settings.backupMaxAgeDays, undefined, log)
    let runs = 0
    let artifacts = 0
    for (const workflowId of retention.workflowIds()) {
      runs += await this.inBatches(retention.expiredRunIds(workflowId, settings), RUN_BATCH, (ids) => retention.deleteRuns(ids))
      const old = [...retention.oldScreenshotIds(workflowId, settings), ...retention.oldFootageIds(workflowId, settings)]
      artifacts += await this.inBatches(old, ARTIFACT_BATCH, (ids) => retention.deleteArtifacts(ids))
      await this.yield()
    }
    if (runs > 0) this.deps.onRunsDeleted()
    if (runs + artifacts > 0) await this.returnSpace()
  }

  private async inBatches(
    ids: readonly string[],
    size: number,
    remove: (batch: readonly string[]) => number,
  ): Promise<number> {
    let deleted = 0
    for (let start = 0; start < ids.length; start += size) {
      deleted += remove(ids.slice(start, start + size))
      await this.yield()
    }
    return deleted
  }

  private async returnSpace(): Promise<void> {
    while (releaseFreePages(this.deps.database)) await this.yield()
    cleanUpDatabase(this.deps.database, this.deps.log, { vacuum: false })
  }

  /** Lets the app breathe, and stops the operation if it was closed meanwhile. */
  private async yield(): Promise<void> {
    await new Promise<void>((resolve) => setImmediate(resolve))
    this.assertOpen()
  }

  private assertOpen(): void {
    if (this.closed) throw new Error(`${appName()} is closing`)
  }

  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(() => {
      this.assertOpen()
      return work()
    })
    this.queue = result.catch(() => undefined)
    return result
  }

  private logFiles(matches: (day: Date, name: string) => boolean): string[] {
    const { logsDirectory } = this.deps
    if (!fs.existsSync(logsDirectory)) return []
    return fs.readdirSync(logsDirectory).flatMap((name) => {
      const day = parseLogFileName(name)
      return day !== null && matches(day, name) ? [path.join(logsDirectory, name)] : []
    })
  }
}

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0)

/** Only the values the page offers are accepted. */
function parseSettings(input: unknown): StorageSettings {
  const given = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>
  return Object.fromEntries(
    Object.entries(STORAGE_LIMIT_CHOICES).map(([key, choices]) => {
      if (!(choices as readonly unknown[]).includes(given[key])) {
        throw new ValidationError(`${key} cannot be ${String(given[key])}`)
      }
      return [key, given[key]]
    }),
  ) as StorageSettings
}
