import fs from "node:fs"
import path from "node:path"
import type { Database } from "./sqlite-types"

type Log = (message: string) => void

/** Pre-upgrade backups kept in `<data folder>/backups`; older ones are deleted. */
export const KEPT_BACKUPS = 1

/** A backup older than this is deleted at startup, the only one included. */
const BACKUP_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000

const BACKUP_FILE = /^apiweave-(.+)-v\d+\.db$/

export function backupsDirectory(databasePath: string): string {
  return path.join(path.dirname(databasePath), "backups")
}

/**
 * Writes a consistent copy of the database to the backups folder before a
 * migration touches it, then keeps only {@link KEPT_BACKUPS}, the new one
 * included. The timestamp leads the name so name order is age order across
 * versions. Older copies are deleted only once the new one is complete.
 */
export function backupDatabase(database: Database, databasePath: string, schemaVersion: number): string {
  const directory = backupsDirectory(databasePath)
  fs.mkdirSync(directory, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, "-")
  const backupPath = path.join(directory, `apiweave-${stamp}-v${schemaVersion}.db`)
  const needed = liveBytes(database)
  const free = freeBytes(directory)
  if (free < needed) {
    throw new Error(
      `Not enough free disk space to back up the database before upgrading it: ` +
        `${megabytes(needed)} needed in ${directory}, ${megabytes(free)} free`,
    )
  }
  try {
    database.prepare("VACUUM INTO ?").run(backupPath)
  } catch (error) {
    fs.rmSync(backupPath, { force: true })
    throw error
  }
  const older = fs
    .readdirSync(directory)
    .filter((name) => BACKUP_FILE.test(name) && name !== path.basename(backupPath))
    .sort()
  for (const stale of older.slice(0, older.length - (KEPT_BACKUPS - 1))) {
    fs.rmSync(path.join(directory, stale), { force: true })
  }
  return backupPath
}

/** Deletes backups older than 14 days by the timestamp in their name, never `keep`. */
export function deleteExpiredBackups(databasePath: string, keep: string | undefined, log?: Log): void {
  const directory = backupsDirectory(databasePath)
  try {
    if (!fs.existsSync(directory)) return
    for (const name of fs.readdirSync(directory)) {
      const stamp = BACKUP_FILE.exec(name)?.[1]
      const file = path.join(directory, name)
      if (stamp === undefined || file === keep) continue
      const taken = Date.parse(stamp.replace(/-(\d\d)-(\d\d)-(\d{3})Z$/, ":$1:$2.$3Z"))
      if (Date.now() - taken > BACKUP_MAX_AGE_MS) fs.rmSync(file, { force: true })
    }
  } catch (error) {
    log?.(`could not delete old backups: ${String(error)}`)
  }
}

/**
 * Switches a file created without `auto_vacuum` to incremental mode, which only
 * a full `VACUUM` can do. A failure is logged and the next launch tries again,
 * since the mode is still not incremental.
 */
export function enableIncrementalVacuum(database: Database, databasePath: string, log?: Log): void {
  try {
    if (database.pragma<number>("auto_vacuum", { simple: true }) === 2) return
    // `VACUUM` writes a temporary copy, then the whole result into the write log.
    const needed = 2 * liveBytes(database)
    const free = freeBytes(path.dirname(databasePath))
    if (free < needed) {
      log?.(`vacuum skipped: ${megabytes(needed)} of free disk space needed, ${megabytes(free)} free`)
      return
    }
    database.pragma("wal_checkpoint(TRUNCATE)")
    database.pragma("auto_vacuum = INCREMENTAL")
    timed(log, "vacuum", () => database.exec("VACUUM"))
  } catch (error) {
    log?.(`vacuum failed: ${String(error)}`)
  }
}

/**
 * Returns free pages to the disk (at most 65536, about 256 MB) and empties the
 * write log. Errors are logged, so it never blocks starting or quitting.
 */
export function cleanUpDatabase(database: Database, log?: Log, { vacuum = true } = {}): void {
  // Not `{ simple: true }`: that steps the statement once, which frees one page.
  const pragmas = [...(vacuum ? ["incremental_vacuum(65536)"] : []), "wal_checkpoint(TRUNCATE)"]
  for (const pragma of pragmas) {
    try {
      database.pragma(pragma)
    } catch (error) {
      log?.(`${pragma} failed: ${String(error)}`)
    }
  }
}

function liveBytes(database: Database): number {
  const read = (name: string): number => database.pragma<number>(name, { simple: true })
  return (read("page_count") - read("freelist_count")) * read("page_size")
}

function freeBytes(directory: string): number {
  const stats = fs.statfsSync(directory)
  return stats.bavail * stats.bsize
}

function megabytes(bytes: number): string {
  return `${Math.ceil(bytes / (1024 * 1024))} MB`
}

/** Throws the first problem `PRAGMA quick_check` reports, coded like SQLite's own corruption error. */
export function assertIntact(database: Database): void {
  const result = database.pragma<string>("quick_check", { simple: true })
  if (result !== "ok") {
    throw Object.assign(new Error(result), { code: "SQLITE_CORRUPT" })
  }
}

export function timed<T>(log: Log | undefined, name: string, work: () => T): T {
  if (!log) return work()
  log(`${name} started`)
  const start = performance.now()
  let outcome = "failed"
  try {
    const result = work()
    outcome = "finished"
    return result
  } finally {
    log(`${name} ${outcome} in ${Math.round(performance.now() - start)} ms`)
  }
}
