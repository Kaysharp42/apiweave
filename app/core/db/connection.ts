import fs from "node:fs"
import path from "node:path"
import { runMigrations } from "./migrations"
import { nodeMetadata } from "./node_metadata"
import {
  assertIntact,
  backupDatabase,
  backupsDirectory,
  cleanUpDatabase,
  deleteExpiredBackups,
  enableIncrementalVacuum,
  timed,
} from "./maintenance"
import { SyncStore } from "./kvstore"
import { StorageSettingsRepository } from "../repositories/StorageSettingsRepository"
import type { Database, BetterSqlite3Factory } from "./sqlite-types"

export type InitDatabaseOptions = {
  readonly userDataPath?: string
  readonly databasePath?: string
  readonly migrationsPath?: string
  readonly log?: (message: string) => void
  readonly beforeUpgrade?: () => void
}

export type InitializedDatabase = {
  readonly database: Database
  readonly databasePath: string
  readonly kvStore: SyncStore
  readonly schemaVersion: number
  close(): void
}

export function openDatabase(options: InitDatabaseOptions | string): Database {
  const databasePath = resolveDatabasePath(options)
  if (databasePath !== ":memory:") {
    fs.mkdirSync(path.dirname(databasePath), { recursive: true })
  }
  const sqliteFactory: BetterSqlite3Factory = require("better-sqlite3")
  const database = new sqliteFactory(databasePath)
  try {
    // Takes effect only while the file is empty, so it comes before anything,
    // the switch to WAL included, writes to it.
    if (database.pragma<number>("page_count", { simple: true }) === 0) {
      database.pragma("auto_vacuum = INCREMENTAL")
    }
    database.pragma("journal_mode = WAL")
    // Shrinks the write log after a large write instead of leaving it at its peak.
    database.pragma("journal_size_limit = 67108864")
    database.pragma("foreign_keys = ON")
    database.function("node_metadata", { deterministic: true }, nodeMetadata)
    return database
  } catch (error) {
    // A failed pragma (a damaged file, a read-only one) still holds an open
    // handle; the caller never receives this instance, so close it here.
    database.close()
    throw error
  }
}

export function initDatabase(options: InitDatabaseOptions | string): InitializedDatabase {
  const databasePath = resolveDatabasePath(options)
  const onDisk = databasePath !== ":memory:"
  const migrationsPath = typeof options === "string" ? undefined : options.migrationsPath
  const log = typeof options === "string" ? undefined : options.log
  let database: Database | undefined
  let backupPath: string | undefined
  try {
    try {
      const opened = openDatabase(options)
      database = opened
      timed(log, "quick_check", () => assertIntact(opened))
    } catch (error) {
      // Only corruption earns the "restore a backup" advice: a locked or
      // read-only file is intact, and restoring over it loses every write
      // since the last upgrade.
      if (!isCorruption(error)) {
        throw new Error(`Could not open the database ${databasePath}: ${errorMessage(error)}`, { cause: error })
      }
      throw new Error(
        `The database ${databasePath} is damaged and cannot be opened: ${errorMessage(error)}. ` +
          `Copies taken before past upgrades are in ${backupsDirectory(databasePath)}.`,
      )
    }
    const opened = database
    let schemaVersion: number
    try {
      schemaVersion = runMigrations(opened, migrationsPath, (currentVersion) => {
        // A fresh file (version 0) has nothing to lose.
        if (onDisk && currentVersion > 0) {
          if (typeof options !== "string") options.beforeUpgrade?.()
          backupPath = backupDatabase(opened, databasePath, currentVersion, log)
        }
      }, log)
    } catch (error) {
      if (backupPath === undefined) throw error
      throw new Error(`${errorMessage(error)}. The database was backed up before the upgrade to ${backupPath}.`)
    }
    if (onDisk) {
      // Old backups go first: they free disk space the vacuum may need.
      const backupAge = (): number | null => new StorageSettingsRepository(new SyncStore(opened)).read().backupMaxAgeDays
      deleteExpiredBackups(databasePath, backupAge, backupPath, log)
      enableIncrementalVacuum(opened, databasePath, log)
      timed(log, "cleanup", () => cleanUpDatabase(opened, log))
    }
    return attachStore(opened, databasePath, schemaVersion)
  } catch (error) {
    database?.close()
    throw error
  }
}

/** Reopen only after the startup thread has checked, migrated and closed the file. */
export function openPreparedDatabase(databasePath: string, schemaVersion: number): InitializedDatabase {
  const database = openDatabase({ databasePath })
  try {
    if (database.pragma<number>("user_version", { simple: true }) !== schemaVersion) {
      throw new Error("Database version changed during startup")
    }
    return attachStore(database, databasePath, schemaVersion)
  } catch (error) {
    database.close()
    throw error
  }
}

function attachStore(database: Database, databasePath: string, schemaVersion: number): InitializedDatabase {
  const kvStore = new SyncStore(database)
  return {
    database,
    databasePath,
    kvStore,
    schemaVersion,
    close: () => {
      kvStore.clearStatements()
      database.close()
    },
  }
}

function isCorruption(error: unknown): boolean {
  const code = error instanceof Error && "code" in error ? error.code : undefined
  return typeof code === "string" && (code.startsWith("SQLITE_CORRUPT") || code === "SQLITE_NOTADB")
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function resolveDatabasePath(options: InitDatabaseOptions | string): string {
  if (typeof options === "string") {
    return path.join(options, "apiweave.db")
  }
  if (options.databasePath !== undefined) {
    return options.databasePath
  }
  if (options.userDataPath !== undefined) {
    return path.join(options.userDataPath, "apiweave.db")
  }
  throw new Error("database path required")
}
