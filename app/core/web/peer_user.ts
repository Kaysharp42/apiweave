import fs from "node:fs/promises"
import type { Socket } from "node:net"
import { appName } from "@shared/utils/appName"
import { getLogger } from "../logging/logger"

const LOOPBACK_V6 = "00000000000000000000000001000000"
const MAPPED_V4 = "0000000000000000FFFF0000"
const ESTABLISHED = "01"
const ROOT = 0

const log = getLogger("peer-user")
let unreadableSaid = false

/**
 * Whether the program at the other end of a loopback connection runs as the
 * user this app runs as. On Linux every user can read the process list, and
 * with it the sign-in link in the browser's arguments. macOS hands a link to
 * the browser without arguments, and Windows shows them to administrators
 * only, so there is nothing to ask there.
 */
export async function isOwnUser(socket: Socket): Promise<boolean> {
  if (process.platform !== "linux") return true
  const uid = process.getuid!()
  const { remoteAddress, remotePort, localAddress, localPort } = socket
  if (remoteAddress === undefined || remotePort === undefined || localAddress === undefined || localPort === undefined) return false
  const { table, unreadable } = await freshTables()
  const user = userOfConnection(table, { address: remoteAddress, port: remotePort }, { address: localAddress, port: localPort })
  // Refused all the same, and said once: every connection would repeat it. A missing tcp6 alone does not come here.
  if (user === undefined && unreadable !== undefined && !unreadableSaid) {
    unreadableSaid = true
    log.warn(`Connections are refused because /proc/net/tcp cannot be read to tell which user they come from. Start ${appName()} where it can read /proc, for example outside a sandbox that hides it.`, unreadable)
  }
  // Root can do everything anyway, and relays such as WSL's connect as root.
  return user === uid || user === ROOT
}

interface Tables {
  readonly table: string
  readonly unreadable: unknown
}

async function readTables(): Promise<Tables> {
  let unreadable: unknown
  const tables = await Promise.all(
    ["/proc/net/tcp", "/proc/net/tcp6"].map((file) =>
      fs.readFile(file, "latin1").catch((error: unknown) => {
        unreadable ??= error
        return ""
      }),
    ),
  )
  return { table: tables.join("\n"), unreadable }
}

let reading: Promise<unknown> = Promise.resolve()
let waiting: Promise<Tables> | undefined

/**
 * The tables, read after this call, so that they hold the connection asked
 * about. A read takes long where there are many connections, and a browser
 * opens many at once: all that ask while one read runs share the next.
 */
function freshTables(): Promise<Tables> {
  waiting ??= reading.then(() => {
    waiting = undefined
    const tables = readTables()
    reading = tables
    return tables
  })
  return waiting
}

interface End {
  readonly address: string
  readonly port: number
}

/** The user id of the client's end in the kernel's table of connections. Only both ends together name one connection. */
export function userOfConnection(table: string, client: End, server: End): number | undefined {
  const from = kernelNames(client)
  const to = kernelNames(server)
  for (const line of table.split("\n")) {
    // Most lines are other connections. Both of the client's names hold the first.
    if (!line.includes(from[0]!)) continue
    const [, local = "", remote = "", state, , , , uid, , inode] = line.trim().split(/\s+/)
    if (!from.includes(local) || !to.includes(remote)) continue
    // A socket its program has closed is listed as root's, without an inode.
    return state === ESTABLISHED && inode !== "0" ? Number(uid) : undefined
  }
  return undefined
}

/**
 * One end as the kernel prints it on the little-endian processors APIWeave is
 * built for. An IPv4 address has a second name, for programs that reach it
 * through an IPv6 socket.
 */
function kernelNames({ address, port }: End): [string, ...string[]] {
  const hexPort = port.toString(16).toUpperCase().padStart(4, "0")
  if (address === "::1") return [`${LOOPBACK_V6}:${hexPort}`]
  const v4 = address.replace(/^::ffff:/i, "").split(".").reverse().map((part) => Number(part).toString(16).toUpperCase().padStart(2, "0")).join("")
  return [`${v4}:${hexPort}`, `${MAPPED_V4}${v4}:${hexPort}`]
}
