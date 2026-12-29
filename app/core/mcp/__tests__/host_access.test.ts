import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { mkdtempSync, rmSync } from "node:fs"
import http from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { IpcRouter } from "../../ipc/router"
import { isOwnUser } from "../../web/peer_user"
import { McpHost } from "../host"

// The lookup itself has its own test; here it is who gets asked, and what a no means.
vi.mock("../../web/peer_user", () => ({ isOwnUser: vi.fn() }))

const ownUser = vi.mocked(isOwnUser)
let dataDir: string
let host: McpHost
let port: number
let token: string

beforeEach(async () => {
  ownUser.mockReset().mockResolvedValue(true)
  dataDir = mkdtempSync(join(tmpdir(), "apiweave-mcp-access-"))
  host = new McpHost({ router: new IpcRouter(), tokenFilePath: join(dataDir, "mcp-token"), version: "test", preferredPort: 0 })
  ;({ port, token } = await host.start())
})

afterEach(async () => {
  await host.stop()
  rmSync(dataDir, { recursive: true, force: true })
})

function send(path: string, options: { token?: string; agent?: http.Agent } = {}): Promise<{ status: number; body: string }> {
  const headers = {
    accept: "application/json, text/event-stream",
    "content-type": "application/json",
    // A session nobody has: whoever gets past the checks is told so, with no server built.
    "mcp-session-id": "none",
    ...(options.token === undefined ? {} : { authorization: `Bearer ${options.token}` }),
  }
  return new Promise((resolve, reject) => {
    const request = http.request({ host: "127.0.0.1", port, path, method: "POST", headers, agent: options.agent ?? false }, (response) => {
      let body = ""
      response.on("data", (chunk) => (body += String(chunk)))
      response.on("end", () => resolve({ status: response.statusCode!, body }))
    })
    request.on("error", reject)
    request.end(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }))
  })
}

describe("McpHost and who is calling", () => {
  it("refuses another user's connection although it has the token", async () => {
    ownUser.mockResolvedValue(false)

    expect(await send("/mcp", { token })).toEqual({ status: 403, body: JSON.stringify({ error: "forbidden_user" }) })
  })

  it("asks only about a caller that has the token, and once for each connection", async () => {
    await send("/mcp")
    await send("/mcp", { token: "another" })
    await send(`/mcp/proof?nonce=${"0".repeat(64)}`)
    expect(ownUser).not.toHaveBeenCalled()

    const agent = new http.Agent({ keepAlive: true, maxSockets: 1 })
    expect((await send("/mcp", { token, agent })).status).toBe(404)
    expect((await send("/mcp", { token, agent })).status).toBe(404)
    agent.destroy()

    expect(ownUser).toHaveBeenCalledTimes(1)
  })

  it("checks the token again once the body is in, since it may have been regenerated meanwhile", async () => {
    const headers = { accept: "application/json, text/event-stream", "content-type": "application/json", "mcp-session-id": "none", authorization: `Bearer ${token}` }
    const request = http.request({ host: "127.0.0.1", port, path: "/mcp", method: "POST", headers, agent: false })
    const status = new Promise<number>((resolve, reject) => {
      request.on("response", (response) => resolve(response.resume().statusCode!))
      request.on("error", reject)
    })
    request.write(`{"jsonrpc":"2.0",`)
    // Who is calling is asked once the token has been found right.
    await vi.waitFor(() => expect(ownUser).toHaveBeenCalled())

    await host.regenerateToken()
    request.end(`"id":1,"method":"ping"}`)

    expect(await status).toBe(401)
  })

  it("answers an address that is none with 400", async () => {
    expect(await send("//", { token })).toEqual({ status: 400, body: JSON.stringify({ error: "malformed_address" }) })
  })
})
