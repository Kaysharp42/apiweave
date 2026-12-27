import { expect, it } from "vitest"
import { userOfConnection } from "../peer_user"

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
  const user = (address: string, port: number): number | undefined => userOfConnection(TABLE, { address, port }, 47391)
  expect(user("127.0.0.1", 40000)).toBe(1001)
  expect(user("127.0.0.2", 40000)).toBe(1002)
  expect(user("::1", 40000)).toBe(1003)
  expect(user("127.0.0.1", 40002)).toBe(1004)
  // Listed as root's, whoever opened it.
  expect(user("127.0.0.1", 40001)).toBeUndefined()
  expect(user("127.0.0.1", 40003)).toBeUndefined()
})
