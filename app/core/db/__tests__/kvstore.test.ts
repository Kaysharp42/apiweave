import { afterEach, describe, expect, it, vi } from "vitest"
import { initDatabase } from "../index"
import { SyncStore } from "../kvstore"
import type { InitializedDatabase } from "../index"

const open: InitializedDatabase[] = []

function openMemory(): InitializedDatabase {
  const db = initDatabase({ databasePath: ":memory:" })
  open.push(db)
  return db
}

describe("SyncStore prepared statement cache", () => {
  afterEach(() => {
    for (const db of open.splice(0)) {
      if (db.database.open) db.close()
    }
  })

  it("prepares each distinct SQL once and binds params per call", () => {
    const db = openMemory()
    const prepare = vi.spyOn(db.database, "prepare")
    const store = new SyncStore(db.database)

    store.exec("CREATE TABLE t (a INTEGER, b TEXT)")
    store.set("INSERT INTO t (a, b) VALUES (?, ?)", [1, "one"])
    store.set("INSERT INTO t (a, b) VALUES (?, ?)", [2, "two"])
    expect(store.get("SELECT b FROM t WHERE a = ?", [1])).toEqual({ b: "one" })
    expect(store.get("SELECT b FROM t WHERE a = ?", [2])).toEqual({ b: "two" })
    expect(store.query("SELECT a FROM t ORDER BY a")).toEqual([{ a: 1 }, { a: 2 }])
    expect(store.query("SELECT a FROM t ORDER BY a")).toEqual([{ a: 1 }, { a: 2 }])

    expect(prepare).toHaveBeenCalledTimes(3)
  })

  it("prepares distinct SQL separately", () => {
    const db = openMemory()
    const prepare = vi.spyOn(db.database, "prepare")
    const store = new SyncStore(db.database)

    store.get("SELECT 1 AS a")
    store.get("SELECT 2 AS b")

    expect(prepare).toHaveBeenCalledTimes(2)
  })

  it("caps the cache at 256 entries with LRU eviction", () => {
    const db = openMemory()
    const prepare = vi.spyOn(db.database, "prepare")
    const store = new SyncStore(db.database)
    const sql = (i: number): string => `SELECT ${i} AS n -- ${i}`

    for (let i = 0; i < 256; i += 1) store.get(sql(i))
    expect(prepare).toHaveBeenCalledTimes(256)

    // Touch #1 so #0 becomes the least recently used.
    store.get(sql(1))
    expect(prepare).toHaveBeenCalledTimes(256)

    // #257 evicts #0, keeping #1.
    store.get(sql(256))
    expect(prepare).toHaveBeenCalledTimes(257)

    store.get(sql(1))
    expect(prepare).toHaveBeenCalledTimes(257)
    store.get(sql(0))
    expect(prepare).toHaveBeenCalledTimes(258)
  })

  it("re-prepares after clearStatements", () => {
    const db = openMemory()
    const prepare = vi.spyOn(db.database, "prepare")
    const store = new SyncStore(db.database)

    store.get("SELECT 1 AS a")
    store.get("SELECT 1 AS a")
    expect(prepare).toHaveBeenCalledTimes(1)

    store.clearStatements()
    store.get("SELECT 1 AS a")
    expect(prepare).toHaveBeenCalledTimes(2)
  })

  it("reuses a statement prepared outside a transaction inside one, including rollback", () => {
    const db = openMemory()
    const prepare = vi.spyOn(db.database, "prepare")
    const store = new SyncStore(db.database)

    store.exec("CREATE TABLE t (a INTEGER)")
    store.set("INSERT INTO t (a) VALUES (?)", [1])
    expect(store.get("SELECT a FROM t WHERE a = ?", [1])).toEqual({ a: 1 })
    expect(prepare).toHaveBeenCalledTimes(2)

    expect(() =>
      store.transaction((tx) => {
        tx.set("INSERT INTO t (a) VALUES (?)", [2])
        expect(tx.get("SELECT a FROM t WHERE a = ?", [2])).toEqual({ a: 2 })
        throw new Error("rollback")
      }),
    ).toThrow("rollback")

    expect(store.query("SELECT a FROM t ORDER BY a")).toEqual([{ a: 1 }])
    expect(prepare).toHaveBeenCalledTimes(3)
  })

  it("keeps working after schema changes", () => {
    const db = openMemory()
    const store = new SyncStore(db.database)

    store.exec("CREATE TABLE t (a INTEGER)")
    store.set("INSERT INTO t (a) VALUES (?)", [1])
    expect(store.query("SELECT * FROM t ORDER BY a")).toEqual([{ a: 1 }])

    store.exec("ALTER TABLE t ADD COLUMN b TEXT")
    store.set("UPDATE t SET b = ? WHERE a = ?", ["x", 1])
    expect(store.query("SELECT * FROM t ORDER BY a")).toEqual([{ a: 1, b: "x" }])

    store.exec("DROP TABLE t")
    store.exec("CREATE TABLE t (a INTEGER)")
    store.set("INSERT INTO t (a) VALUES (?)", [2])
    expect(store.query("SELECT * FROM t ORDER BY a")).toEqual([{ a: 2 }])
  })

  it("clears statements on close and makes the store unusable", () => {
    const db = openMemory()
    const clear = vi.spyOn(db.kvStore, "clearStatements")

    db.kvStore.get("SELECT 1 AS a")
    expect(() => db.close()).not.toThrow()
    expect(clear).toHaveBeenCalledTimes(1)
    expect(() => db.kvStore.get("SELECT 1 AS a")).toThrow()
  })
})
