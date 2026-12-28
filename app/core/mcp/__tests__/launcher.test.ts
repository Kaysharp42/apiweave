import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createHmac, randomBytes } from "node:crypto"
import { mkdtempSync, rmSync } from "node:fs"
import http from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js"
import { ToolListChangedNotificationSchema, type CallToolResult } from "@modelcontextprotocol/sdk/types.js"
import { IpcRouter } from "../../ipc/router"
import { registerAllHandlers } from "../../ipc/handlers"
import { createMcpBenchmarkRuntime } from "../harness/services"
import type { McpBenchmarkRuntime } from "../harness/types"
import { AgentBranchGuard } from "../agent_branch_guard"
import { McpHost } from "../host"
import { McpLauncher } from "../launcher/launcher"
import { loadToken, saveTokenInfo } from "../token-file"
import { MCP_CATALOG_FILE, MCP_TOKEN_FILE, mcpProof, readCatalog } from "../launcher/contract"

let dataDir: string
let runtime: McpBenchmarkRuntime
let host: McpHost
let router: IpcRouter
let agent: Client | null = null
let launcher: McpLauncher | null = null
const others: http.Server[] = []

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), "apiweave-mcp-launcher-"))
  runtime = createMcpBenchmarkRuntime()
  router = new IpcRouter()
  registerAllHandlers(router, runtime.deps)
  host = new McpHost({
    router,
    tokenFilePath: join(dataDir, MCP_TOKEN_FILE),
    catalogFilePath: join(dataDir, MCP_CATALOG_FILE),
    version: "test",
    preferredPort: 0,
  })
})

afterEach(async () => {
  await agent?.close()
  await launcher?.close()
  agent = null
  launcher = null
  await host.stop()
  for (const server of others.splice(0)) {
    server.closeAllConnections()
    server.close()
  }
  runtime.db.close()
  rmSync(dataDir, { recursive: true, force: true })
})

/** An agent connected to a launcher over an in-memory pair, as an agent is over stdio. */
async function connectAgent(options: { startApp?: () => void; startTimeoutMs?: number; name?: string } = {}): Promise<Client> {
  const { name = "launcher-test-agent", ...launcherOptions } = options
  const [agentSide, launcherSide] = InMemoryTransport.createLinkedPair()
  launcher = new McpLauncher({ agent: launcherSide as never, dataDir, retryIntervalMs: 20, ...launcherOptions })
  await launcher.start()
  agent = new Client({ name, version: "1" })
  await agent.connect(agentSide as never)
  return agent
}

/**
 * The port in the token file of an app that has quit. The one it really served on is free again, so
 * another test's server may be given it and answer in the app's place; `listen(0)` never gives this one.
 */
const NOBODY_LISTENS_PORT = 2

/** The app ran once with MCP on, then quit: its token and catalog are on disk, nothing is listening. */
async function appRanBefore(): Promise<void> {
  const { token } = await host.start()
  await host.stop()
  saveTokenInfo(join(dataDir, MCP_TOKEN_FILE), { token, port: NOBODY_LISTENS_PORT })
}

function text(result: unknown): string {
  const content = (result as CallToolResult).content[0]
  return content?.type === "text" ? content.text : ""
}

describe("McpLauncher", () => {
  it("answers the handshake and the lists from the catalog while the app is closed, and starts it", async () => {
    await appRanBefore()
    let started = 0
    const client = await connectAgent({ startApp: () => void (started += 1) })

    expect(client.getServerVersion()?.name).toBe("APIWeave")
    expect(client.getInstructions()).toBe(readCatalog(join(dataDir, MCP_CATALOG_FILE))?.instructions)
    const tools = await client.listTools()
    expect(tools.tools.map((tool) => tool.name)).toContain("workflows_search")
    // Started once, after finding nothing listening — not once per request.
    await expect.poll(() => started).toBe(1)
  })

  it("passes a tool call to the app once it has started, then lets the agent re-read the lists", async () => {
    await appRanBefore()
    const client = await connectAgent({ startApp: () => void host.start() })
    let listChanged = 0
    client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
      listChanged += 1
    })
    await client.listTools()

    const result = await client.callTool({ name: "server_info", arguments: {} })

    expect(result.isError, text(result)).toBeFalsy()
    expect(text(result)).toContain("APIWeave")
    expect(host.getSessionCount()).toBe(1)
    await expect.poll(() => listChanged).toBe(1)
  })

  it("serves the same tool list the app serves", async () => {
    await host.start()
    const client = await connectAgent({ startApp: () => undefined })
    await client.callTool({ name: "server_info", arguments: {} })

    const live = await client.listTools()

    expect(live.tools).toEqual(readCatalog(join(dataDir, MCP_CATALOG_FILE))?.tools.tools)
  })

  it("lists the e2e prompt's word slots to a client that splits on spaces, with the app closed or open", async () => {
    await appRanBefore()
    const client = await connectAgent({ name: "opencode", startApp: () => void host.start() })
    const slotCount = async (): Promise<number | undefined> =>
      (await client.listPrompts()).prompts.find((prompt) => prompt.name === "e2e")?.arguments?.length

    expect(await slotCount()).toBe(200)
    await client.callTool({ name: "server_info", arguments: {} })
    expect(await slotCount()).toBe(200)
  })

  it("opens a new session when the app restarts underneath it", async () => {
    await host.start()
    const client = await connectAgent({ startApp: () => void host.start() })
    await client.callTool({ name: "server_info", arguments: {} })

    // A restart takes a fresh ephemeral port here, written to the token file.
    await host.stop()
    await host.start()
    const result = await client.callTool({ name: "workspaces_list", arguments: {} })

    expect(result.isError, text(result)).toBeFalsy()
    expect(host.getSessionCount()).toBe(1)
  })

  it("is the same client to the app across the sessions it opens", async () => {
    const guard = new AgentBranchGuard({ openBranch: () => "main", workflowName: () => null })
    const seen = vi.spyOn(guard, "see")
    host = new McpHost({
      router,
      guard,
      tokenFilePath: join(dataDir, MCP_TOKEN_FILE),
      catalogFilePath: join(dataDir, MCP_CATALOG_FILE),
      version: "test",
      preferredPort: 0,
    })
    await host.start()
    const client = await connectAgent({ startApp: () => void host.start() })
    await client.callTool({ name: "workflows_search", arguments: { workspaceId: "ws-1" } })
    await host.stop()
    await host.start()
    await client.callTool({ name: "workflows_search", arguments: { workspaceId: "ws-1" } })

    const ids = seen.mock.calls.map(([id]) => id)
    expect(ids).toEqual([ids[0], ids[0]])
    expect(ids[0]).toMatch(/^[A-Za-z0-9-]{36}$/)
  })

  it("tells the agent what to do when the app never comes up", async () => {
    await appRanBefore()
    const client = await connectAgent({ startApp: () => undefined, startTimeoutMs: 100 })

    const result = await client.callTool({ name: "server_info", arguments: {} })

    expect(result.isError).toBe(true)
    expect(text(result)).toMatch(/did not start its MCP server.*Settings → MCP server is on/)
  })

  it("says the app has to be opened once when it has never recorded how to start", async () => {
    await appRanBefore()
    const client = await connectAgent()

    const result = await client.callTool({ name: "server_info", arguments: {} })

    expect(result.isError).toBe(true)
    expect(text(result)).toMatch(/has not been opened on this computer yet/)
  })
})

function savedToken(): string {
  return loadToken(join(dataDir, MCP_TOKEN_FILE))!
}

/** Another program listening where the token file points, keeping every byte it is sent. */
async function otherProgram(answer: http.RequestListener, port = 0): Promise<{ port: number; received: () => string }> {
  const server = http.createServer(answer)
  others.push(server)
  let received = ""
  server.on("connection", (socket) => socket.on("data", (chunk) => (received += String(chunk))))
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve))
  const at = (server.address() as AddressInfo).port
  saveTokenInfo(join(dataDir, MCP_TOKEN_FILE), { token: savedToken(), port: at })
  return { port: at, received: () => received }
}

/** It was asked for a proof, and got neither the token nor anything the agent said. */
function expectNothingGiven(received: string): void {
  expect(received).toContain("GET /mcp/proof?nonce=")
  expect(received).not.toContain(savedToken())
  expect(received).not.toMatch(/authorization|server_info|clientInfo/i)
}

/** What the app itself would answer on this port, so a test fails only by the one thing its answer gets wrong. */
function rightProof(req: http.IncomingMessage): string {
  const nonce = new URL(req.url!, "http://app").searchParams.get("nonce")!
  return JSON.stringify({ proof: mcpProof(savedToken(), nonce, req.socket.localPort!) })
}

describe("McpLauncher and what listens on the app's port", () => {
  it.each<[string, http.RequestListener]>([
    ["no proof", (_, res) => res.end("{}")],
    ["a wrong proof", (_, res) => res.end(JSON.stringify({ proof: "0".repeat(64) }))],
    ["a redirect", (req, res) => res.writeHead(302, { location: "/mcp" }).end(rightProof(req))],
    ["too long an answer", (req, res) => res.end(rightProof(req) + " ".repeat(2000))],
    ["an answer that comes too late", (req, res) => void setTimeout(() => res.end(rightProof(req)), 6_000)],
    ["the 404 of an app that cannot give one", (_, res) => res.writeHead(404).end(JSON.stringify({ error: "not_found" }))],
  ])("gives nothing to a program that answers with %s, and starts the app", async (_, answer) => {
    await appRanBefore()
    const other = await otherProgram(answer)
    // The app finds its port taken, picks another and records it.
    host = new McpHost({ router, tokenFilePath: join(dataDir, MCP_TOKEN_FILE), version: "test", preferredPort: other.port })
    const client = await connectAgent({ startApp: () => void host.start() })

    const result = await client.callTool({ name: "server_info", arguments: {} })

    expect(result.isError, text(result)).toBeFalsy()
    expect(host.getConfig()!.port).not.toBe(other.port)
    expectNothingGiven(other.received())
  })

  it("gives nothing to a program that passes the question on to the app on another port", async () => {
    await host.start()
    const appPort = host.getConfig()!.port
    const other = await otherProgram((req, res) => {
      http.get(`http://127.0.0.1:${appPort}${req.url}`, (answer) => answer.pipe(res.writeHead(answer.statusCode!)))
    })
    const client = await connectAgent({ startApp: () => undefined, startTimeoutMs: 200 })

    const result = await client.callTool({ name: "server_info", arguments: {} })

    expect(text(result)).toContain(`Something answers on port ${other.port} without proving that it is APIWeave`)
    expect(text(result)).toContain("quit it and open it again")
    expectNothingGiven(other.received())
  })

  it("asks again on an open session, so what takes the port after the app gets nothing", async () => {
    await host.start()
    const client = await connectAgent({ startApp: () => void host.start() })
    await client.callTool({ name: "server_info", arguments: {} })
    const { port } = host.getConfig()!
    await host.stop()
    const other = await otherProgram((_, res) => res.end("{}"), port)
    // The open session's event stream reconnects by itself.
    await expect.poll(() => other.received(), { timeout: 10_000 }).toContain("GET /mcp/proof")

    const result = await client.callTool({ name: "server_info", arguments: {} })

    expect(result.isError, text(result)).toBeFalsy()
    expectNothingGiven(other.received())
  })
})

describe("McpHost's proof", () => {
  async function ask(port: number, nonce: string, headers: Record<string, string> = {}): Promise<{ status: number; body: unknown }> {
    return new Promise((resolve, reject) => {
      http
        .get(`http://127.0.0.1:${port}/mcp/proof?nonce=${nonce}`, { headers }, (res) => {
          let body = ""
          res.on("data", (chunk) => (body += String(chunk)))
          res.on("end", () => resolve({ status: res.statusCode!, body: JSON.parse(body) }))
        })
        .on("error", reject)
    })
  }

  it("needs no token, covers the port it listens on, and answers only this computer's own names", async () => {
    const { token, port } = await host.start()
    const nonce = randomBytes(32).toString("hex")
    const proof = createHmac("sha256", token).update(`apiweave-mcp-proof-v1\n${nonce}\n${port}`).digest("hex")

    expect(await ask(port, nonce)).toEqual({ status: 200, body: { proof } })
    expect((await ask(port, nonce, { host: "elsewhere.example" })).status).toBe(403)
    expect((await ask(port, nonce, { origin: "http://elsewhere.example" })).status).toBe(403)
    for (const wrong of ["", nonce.slice(2), `${nonce}00`, nonce.repeat(100), "z".repeat(64)]) {
      expect((await ask(port, wrong)).status, `${wrong.length} characters`).toBe(400)
    }
  })
})
