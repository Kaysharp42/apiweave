import fs from "node:fs"
import path from "node:path"
import type { Database } from "./sqlite-types"

/** Pre-upgrade backups kept in `<data folder>/backups`; older ones are deleted. */
export const KEPT_BACKUPS = 5

const BACKUP_FILE = /^apiweave-.+-v\d+\.db$/

export function backupsDirectory(databasePath: string): string {
  return path.join(path.dirname(databasePath), "backups")
}

/**
 * Writes a consistent copy of the database to the backups folder before a
 * migration touches it, then keeps only the newest {@link KEPT_BACKUPS}. The
 * timestamp leads the name so name order is age order across versions.
 */
export function backupDatabase(database: Database, databasePath: string, schemaVersion: number): string {
  const directory = backupsDirectory(databasePath)
  fs.mkdirSync(directory, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, "-")
  const backupPath = path.join(directory, `apiweave-${stamp}-v${schemaVersion}.db`)
  database.prepare("VACUUM INTO ?").run(backupPath)
  const backups = fs.readdirSync(directory).filter((name) => BACKUP_FILE.test(name)).sort()
  for (const stale of backups.slice(0, -KEPT_BACKUPS)) {
    fs.rmSync(path.join(directory, stale), { force: true })
  }
  return backupPath
}

/** Throws the first problem `PRAGMA quick_check` reports, coded like SQLite's own corruption error. */
export function assertIntact(database: Database): void {
  const result = database.pragma<string>("quick_check", { simple: true })
  if (result !== "ok") {
    throw Object.assign(new Error(result), { code: "SQLITE_CORRUPT" })
  }
}

export function timed<T>(log: ((message: string) => void) | undefined, name: string, work: () => T): T {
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
