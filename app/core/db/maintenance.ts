import fs from "node:fs"
import path from "node:path"
import type { Database } from "./sqlite-types"

type Log = (message: string) => void

/** Pre-upgrade backups kept in `<data folder>/backups`; older ones are deleted. */
export const KEPT_BACKUPS = 1

const BACKUP_FILE = /^apiweave-(.+)-v\d+\.db$/

export function backupsDirectory(databasePath: string): string {
  return path.join(path.dirname(databasePath), "backups")
}

/**
 * Copies the database to the backups folder before a migration touches it, and
 * returns the copy's path. Each migration commits by itself, so a failed
 * upgrade can leave a half-upgraded file: the database remembers its copy in
 * `pending_upgrade_backup` until the last migration drops that table, and a
 * retry keeps the original instead of replacing it with the half-upgraded file.
 * Older copies are deleted only once this one is complete.
 */
export function backupDatabase(database: Database, databasePath: string, schemaVersion: number, log?: Log): string {
  const directory = backupsDirectory(databasePath)
  fs.mkdirSync(directory, { recursive: true })
  let backupPath = originalBackup(database, directory, schemaVersion)
  if (backupPath) log?.(`keeping the pre-upgrade backup ${backupPath}`)
  else backupPath = timed(log, "backup (VACUUM INTO)", () => createBackup(database, directory, schemaVersion))
  const older = fs
    .readdirSync(directory)
    .filter((name) => BACKUP_FILE.test(name) && name !== path.basename(backupPath))
    .sort()
  for (const stale of older.slice(0, older.length - (KEPT_BACKUPS - 1))) {
    fs.rmSync(path.join(directory, stale), { force: true })
  }
  return backupPath
}

/**
 * The copy an unfinished upgrade took. Undefined when there is none, when its
 * file is gone or damaged, or when no migration has committed since: an older
 * release may have changed the database in the meantime, so it needs a new copy.
 * That replaced copy goes first, or a nearly full disk could not hold the new one.
 */
function originalBackup(database: Database, directory: string, schemaVersion: number): string | undefined {
  if (!database.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'pending_upgrade_backup'").get()) return undefined
  const backup = database.prepare<{ name: string; version: number }>("SELECT name, version FROM pending_upgrade_backup").get()
  if (!backup) return undefined
  const file = path.join(directory, path.basename(backup.name))
  if (backup.version < schemaVersion && isIntactCopy(database, file, backup.version)) return file
  fs.rmSync(file, { force: true })
  return undefined
}

function isIntactCopy(database: Database, file: string, version: number): boolean {
  if (!fs.existsSync(file)) return false
  try {
    database.prepare("ATTACH ? AS original").run(file)
    try {
      return (
        database.pragma<number>("original.user_version", { simple: true }) === version &&
        database.pragma<string>("original.quick_check", { simple: true }) === "ok"
      )
    } finally {
      database.exec("DETACH original")
    }
  } catch {
    return false
  }
}

function createBackup(database: Database, directory: string, schemaVersion: number): string {
  // What an interrupted attempt left would take the space this one needs.
  const partial = path.join(directory, "apiweave.db.partial")
  const removePartial = (): void => {
    for (const file of [partial, `${partial}-journal`]) fs.rmSync(file, { force: true })
  }
  removePartial()
  const needed = liveBytes(database)
  const free = freeBytes(directory)
  if (free < needed) {
    throw new Error(
      `Not enough free disk space to back up the database before upgrading it: ` +
        `${megabytes(needed)} needed in ${directory}, ${megabytes(free)} free`,
    )
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, "-")
  const backupPath = path.join(directory, `apiweave-${stamp}-v${schemaVersion}.db`)
  try {
    database.exec("DROP TABLE IF EXISTS pending_upgrade_backup")
    database.prepare("VACUUM INTO ?").run(partial)
    fs.renameSync(partial, backupPath)
    database
      .prepare("CREATE TABLE pending_upgrade_backup AS SELECT ? AS name, CAST(? AS INTEGER) AS version")
      .run(path.basename(backupPath), schemaVersion)
  } catch (error) {
    removePartial()
    fs.rmSync(backupPath, { force: true })
    throw error
  }
  return backupPath
}

export type Backup = { readonly file: string; readonly takenAt: number; readonly bytes: number }

/** Every file in the backups folder named like a backup, dated by the timestamp in its name. */
export function listBackups(databasePath: string): readonly Backup[] {
  const directory = backupsDirectory(databasePath)
  if (!fs.existsSync(directory)) return []
  return fs.readdirSync(directory).flatMap((name) => {
    const stamp = BACKUP_FILE.exec(name)?.[1]
    if (stamp === undefined) return []
    const file = path.join(directory, name)
    const takenAt = Date.parse(stamp.replace(/-(\d\d)-(\d\d)-(\d{3})Z$/, ":$1:$2.$3Z"))
    return [{ file, takenAt, bytes: fs.statSync(file).size }]
  })
}

/** The backups older than `maxAgeDays`; `null` keeps them all. */
export function expiredBackups(databasePath: string, maxAgeDays: number | null): readonly Backup[] {
  if (maxAgeDays === null) return []
  const cutoff = Date.now() - maxAgeDays * 86_400_000
  return listBackups(databasePath).filter((backup) => backup.takenAt < cutoff)
}

/**
 * Deletes the backups past the saved age limit, never `keep`. The limit is read
 * inside, so a database that cannot give it only skips this step.
 */
export function deleteExpiredBackups(
  databasePath: string,
  maxAgeDays: () => number | null,
  keep: string | undefined,
  log?: Log,
): void {
  try {
    for (const { file } of expiredBackups(databasePath, maxAgeDays())) {
      if (file !== keep) fs.rmSync(file, { force: true })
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

/** Unused space inside the database file. */
export function unusedBytes(database: Database): number {
  const read = (name: string): number => database.pragma<number>(name, { simple: true })
  return read("freelist_count") * read("page_size")
}

/**
 * Returns up to 512 free pages (2 MB) to the disk. True while another call
 * would return more, so a caller can yield to the event loop between steps.
 */
export function releaseFreePages(database: Database): boolean {
  const free = (): number => database.pragma<number>("freelist_count", { simple: true })
  const before = free()
  // Not `{ simple: true }`: see `cleanUpDatabase`.
  database.pragma("incremental_vacuum(512)")
  const after = free()
  return after > 0 && after < before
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
