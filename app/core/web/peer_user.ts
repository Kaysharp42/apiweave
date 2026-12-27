import fs from "node:fs/promises"
import type { Socket } from "node:net"

const LOOPBACK_V6 = "00000000000000000000000001000000"
const ESTABLISHED = "01"
const ROOT = 0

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
  const { remoteAddress, remotePort, localPort } = socket
  if (remoteAddress === undefined || remotePort === undefined || localPort === undefined) return false
  const tables = await Promise.all(["/proc/net/tcp", "/proc/net/tcp6"].map((file) => fs.readFile(file, "latin1").catch(() => "")))
  const user = userOfConnection(tables.join("\n"), { address: remoteAddress, port: remotePort }, localPort)
  // Root can do everything anyway, and relays such as WSL's connect as root.
  return user === uid || user === ROOT
}

/** The user id of the client's end in the kernel's table of connections. */
export function userOfConnection(table: string, client: { readonly address: string; readonly port: number }, serverPort: number): number | undefined {
  // An IPv4 address stands last in a table of IPv6 sockets too.
  const from = `${hexAddress(client.address)}:${hexPort(client.port)}`
  for (const line of table.split("\n")) {
    const [, local, remote, state, , , , uid, , inode] = line.trim().split(/\s+/)
    if (local?.endsWith(from) !== true || remote?.endsWith(`:${hexPort(serverPort)}`) !== true) continue
    // A socket its program has closed is listed as root's, without an inode.
    return state === ESTABLISHED && inode !== "0" ? Number(uid) : undefined
  }
  return undefined
}

const hexPort = (port: number): string => port.toString(16).toUpperCase().padStart(4, "0")

/** As the kernel prints it on the little-endian processors APIWeave is built for. */
function hexAddress(address: string): string {
  if (address === "::1") return LOOPBACK_V6
  return address.split(".").reverse().map((part) => Number(part).toString(16).toUpperCase().padStart(2, "0")).join("")
}
