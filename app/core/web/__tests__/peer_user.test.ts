import fs from "node:fs/promises"
import type { Socket } from "node:net"
import { afterEach, describe, expect, it, vi } from "vitest"
import { bindLogBackend } from "../../logging/logger"
import { isOwnUser, userOfConnection } from "../peer_user"

/** Lines of a Linux kernel's tables, for a server on port 47391 (B91F) and clients on 40000 (9C40). */
const TABLE = `  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode
   0: 0100007F:B91F 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 13950 1 0
   1: 0100007F:B91F 0100007F:9C40 01 00000000:00000000 00:00000000 00000000  1000        0 14000 1 0
   2: 0100007F:9C40 0100007F:B91F 01 00000000:00000000 00:00000000 00000000  1001        0 14001 1 0
   3: 0200007F:9C40 0100007F:B91F 01 00000000:00000000 00:00000000 00000000  1002        0 14002 1 0
   4: 0100007F:9C41 0100007F:B91F 05 00000000:00000000 00:00000000 00000000     0        0 0 1 0
   0: 00000000000000000000000001000000:9C40 00000000000000000000000001000000:B91F 01 00000000:00000000 00:00000000 00000000  1003        0 14003 1 0
   1: 0000000000000000FFFF00000100007F:9C42 0000000000000000FFFF00000100007F:B91F 01 00000000:00000000 00:00000000 00000000  1004        0 14004 1 0`

it("finds the user of the client's end, and nobody for a socket its program has closed", () => {
  const user = (address: string, port: number): number | undefined => userOfConnection(TABLE, { address, port }, { address: address === "::1" ? "::1" : "127.0.0.1", port: 47391 })
  expect(user("127.0.0.1", 40000)).toBe(1001)
  expect(user("127.0.0.2", 40000)).toBe(1002)
  expect(user("::1", 40000)).toBe(1003)
  expect(user("127.0.0.1", 40002)).toBe(1004)
  // Listed as root's, whoever opened it.
  expect(user("127.0.0.1", 40001)).toBeUndefined()
  expect(user("127.0.0.1", 40003)).toBeUndefined()
})

it("takes only the row whose both ends are this connection's", () => {
  // The same client's address and port, connected to another program first.
  const row = (client: string, server: string, uid: number): string => `   0: ${client}:9C40 ${server}:B91F 01 00000000:00000000 00:00000000 00000000  ${uid}        0 14001 1 0`
  const user = (rows: string[], address: string): number | undefined => userOfConnection(rows.join("\n"), { address, port: 40000 }, { address, port: 47391 })
  const mapped = (v4: string): string => `0000000000000000FFFF0000${v4}`
  expect(user([row("0100007F", "0200007F", 1000), row("0100007F", "0100007F", 1001)], "127.0.0.1")).toBe(1001)
  expect(user([row(mapped("0100007F"), mapped("0200007F"), 1000), row(mapped("0100007F"), mapped("0100007F"), 1001)], "127.0.0.1")).toBe(1001)
  expect(user([row("0100007F", "0100007F", 1001)], "::ffff:127.0.0.1")).toBe(1001)
  const v6 = "00000000000000000000000001000000"
  expect(user([row(v6, "0000000000000000000000000200007F", 1000), row(v6, v6, 1001)], "::1")).toBe(1001)
})

describe.skipIf(process.platform !== "linux")("whose a connection is", () => {
  afterEach(() => vi.restoreAllMocks())

  /** The server's end of a connection from 127.0.0.1:40000 to port 47391. */
  const socket = { remoteAddress: "127.0.0.1", remotePort: 40000, localAddress: "127.0.0.1", localPort: 47391 } as Socket
  const row = (uid: number): string => `   0: 0100007F:9C40 0100007F:B91F 01 00000000:00000000 00:00000000 00000000  ${uid}        0 14001 1 0`

  const kernel = (table: string | null): void => {
    vi.spyOn(fs, "readFile").mockImplementation((async (file: string) => {
      if (table === null) throw new Error(`EACCES: ${file}`)
      return file === "/proc/net/tcp" ? table : ""
    }) as never)
  }

  it.each<[string, string, boolean]>([
    ["this user's", row(process.getuid?.() ?? 0), true],
    ["root's", row(0), true],
    ["another user's", row((process.getuid?.() ?? 0) + 1), false],
    ["in no row", "", false],
  ])("lets in only the app's own user and root: %s", async (_, table, own) => {
    kernel(table)

    await expect(isOwnUser(socket)).resolves.toBe(own)
  })

  it("answers from a read that started after the question, one for all that wait", async () => {
    const reads: ((table: string) => void)[] = []
    const read = vi.spyOn(fs, "readFile").mockImplementation(((file: string) =>
      file === "/proc/net/tcp" ? new Promise<string>((resolve) => reads.push(resolve)) : Promise.resolve("")) as never)
    const own = row(process.getuid!())

    const first = isOwnUser(socket)
    await vi.waitFor(() => expect(reads).toHaveLength(1))
    // Asked while that read runs, which may be too old to hold their connections.
    const later = [isOwnUser(socket), isOwnUser(socket)]
    reads[0]!("")
    await expect(first).resolves.toBe(false)
    await vi.waitFor(() => expect(reads).toHaveLength(2))
    reads[1]!(own)

    await expect(Promise.all(later)).resolves.toEqual([true, true])
    expect(read).toHaveBeenCalledTimes(4)
  })

  it("refuses where the table cannot be read, and says so once in the log", async () => {
    const warnings: string[] = []
    bindLogBackend({ write: (level, _, message) => void (level === "warn" && warnings.push(message)) })
    kernel(null)

    await expect(isOwnUser(socket)).resolves.toBe(false)
    await expect(isOwnUser(socket)).resolves.toBe(false)
    expect(warnings).toEqual([expect.stringMatching(/\/proc\/net\/tcp cannot be read.*Start APIWeave where it can read \/proc/)])
  })
})
