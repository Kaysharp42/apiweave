import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createHmac, randomBytes } from "node:crypto"
import { mkdtempSync, rmSync } from "node:fs"
import http from "node:http"
import net, { type AddressInfo } from "node:net"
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
async function connectAgent(
  options: Partial<Omit<ConstructorParameters<typeof McpLauncher>[0], "agent" | "dataDir">> & { name?: string } = {},
): Promise<Client> {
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

  it("is the agent to the app, also when the agent asks what the server speaks before it says who it is", async () => {
    await host.start()
    const names: string[] = []
    const hosted = host as unknown as { handleInitialize: (...args: unknown[]) => Promise<void> }
    const initialize = hosted.handleInitialize.bind(host)
    hosted.handleInitialize = (req, res, body, url) => {
      names.push((body as { params: { clientInfo: { name: string } } }).params.clientInfo.name)
      return initialize(req, res, body, url)
    }
    const [agentSide, launcherSide] = InMemoryTransport.createLinkedPair()
    launcher = new McpLauncher({ agent: launcherSide as never, dataDir, startApp: () => undefined })
    await launcher.start()
    const answer = new Promise((resolve) => (agentSide.onmessage = resolve))
    await agentSide.start()
    await agentSide.send({ jsonrpc: "2.0", id: "probe", method: "server/discover" })

    expect(await answer).toMatchObject({ id: "probe", error: { code: -32601 } })
    agent = new Client({ name: "newer-agent", version: "1" })
    await agent.connect(agentSide as never)
    await agent.callTool({ name: "server_info", arguments: {} })
    expect(names).toEqual(["newer-agent"])
  })

  it("is the same client to the app across the sessions it opens", async () => {
    const guard = new AgentBranchGuard({ openBranch: () => "main", workflowName: () => null, launches: { launchBranch: () => undefined, setLaunchBranch: () => undefined } })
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
    expect(text(result)).toMatch(/did not start its MCP server.*Open APIWeave and check that Settings → MCP server is on/)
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

/** What the app itself would answer here, so a test fails only by the one thing its answer gets wrong. */
function rightProof(req: http.IncomingMessage): string {
  const nonce = new URL(req.url!, "http://app").searchParams.get("nonce")!
  const { localPort, remoteAddress, remotePort } = req.socket
  return JSON.stringify({ proof: mcpProof(savedToken(), nonce, localPort!, { address: remoteAddress!, port: remotePort! }) })
}

describe("mcpProof", () => {
  it("names a client on IPv4 the same whichever way its address is written", () => {
    const proof = (address: string): string => mcpProof("token", "nonce", 1, { address, port: 2 })
    expect(proof("::ffff:127.0.0.1")).toBe(proof("127.0.0.1"))
    expect(proof("127.0.0.2")).not.toBe(proof("127.0.0.1"))
  })
})

describe("McpLauncher and what listens on the app's port", () => {
  it.each<[string, http.RequestListener]>([
    ["no proof", (_, res) => res.end("{}")],
    ["a wrong proof", (_, res) => res.end(JSON.stringify({ proof: "0".repeat(64) }))],
    ["a redirect", (req, res) => res.writeHead(302, { location: "/mcp" }).end(rightProof(req))],
    ["too long an answer", (req, res) => res.end(rightProof(req) + " ".repeat(2000))],
    ["an answer that comes too late", (req, res) => {
      // Made while the connection is still there to be named.
      const proof = rightProof(req)
      setTimeout(() => res.end(proof), 6_000)
    }],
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

  it.each<[string, (launcher: net.Socket) => { localAddress: string; localPort: number } | object]>([
    ["from a port of its own", () => ({})],
    // Only Linux lets a program use every 127.x address without setting it up.
    ...(process.platform === "linux"
      ? [["from another address under the launcher's port number", (socket: net.Socket) => ({ localAddress: "127.0.0.2", localPort: socket.remotePort! })] as const]
      : []),
  ])("gives nothing to a program that keeps the connection, leaves the port and asks the app on it %s", async (_, from) => {
    await appRanBefore()
    let received = ""
    let connection: net.Socket | undefined
    const holder = net.createServer((socket) => {
      connection = socket
      socket.on("error", () => undefined)
      socket.on("data", async (chunk) => {
        const first = received === ""
        received += String(chunk)
        if (!first) return
        const path = received.split(" ")[1]!
        // Stops listening at once; this connection stays, and the port is the app's to take.
        holder.close()
        host = new McpHost({ router, tokenFilePath: join(dataDir, MCP_TOKEN_FILE), version: "test", preferredPort: port })
        await host.start()
        http.get({ host: "127.0.0.1", port, path, agent: false, ...from(socket) }, (answer) => {
          let body = ""
          answer.on("data", (part) => (body += String(part)))
          answer.on("end", () => socket.write(`HTTP/1.1 200 OK\r\ncontent-length: ${Buffer.byteLength(body)}\r\n\r\n${body}`))
        })
      })
    })
    await new Promise<void>((resolve) => holder.listen(0, "127.0.0.1", resolve))
    const port = (holder.address() as AddressInfo).port
    saveTokenInfo(join(dataDir, MCP_TOKEN_FILE), { token: savedToken(), port })
    const client = await connectAgent({ startApp: () => undefined })

    const result = await client.callTool({ name: "server_info", arguments: {} })
    connection?.destroy()

    expect(result.isError, text(result)).toBeFalsy()
    expect(host.getConfig()!.port).toBe(port)
    expectNothingGiven(received)
  })

  it("asks again on an open session, so what takes the port after the app gets nothing", async () => {
    await host.start()
    const streams = vi.spyOn(host as unknown as { handleSessionStream: (id: string, req: http.IncomingMessage, res: http.ServerResponse) => Promise<void> }, "handleSessionStream")
    const client = await connectAgent({ startApp: () => void host.start() })
    await client.callTool({ name: "server_info", arguments: {} })
    // Stopped while the stream is still being opened, the session never tries it again.
    await expect.poll(() => streams.mock.calls.some(([, req, res]) => req.method === "GET" && res.headersSent)).toBe(true)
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

/** Holds back every answer to the calls of one domain until released. */
function holdCalls(domain: string): { reached: () => number; release: () => void } {
  const dispatch = router.dispatch.bind(router)
  let reached = 0
  let release = (): void => undefined
  const released = new Promise<void>((resolve) => (release = resolve))
  vi.spyOn(router, "dispatch").mockImplementation(async (request, options) => {
    if (request.domain === domain) {
      reached += 1
      await released
    }
    return dispatch(request, options)
  })
  return { reached: () => reached, release }
}

/** Keeps the app's next proof back until `answer` is called. */
function holdNextProof(): { asked: Promise<void>; answer: () => void } {
  const hosted = host as unknown as { prove: (...args: unknown[]) => void }
  const prove = hosted.prove.bind(host)
  let answer = (): void => undefined
  const asked = new Promise<void>((resolve) => {
    vi.spyOn(hosted, "prove").mockImplementationOnce((...args) => {
      answer = () => prove(...args)
      resolve()
    })
  })
  return { asked, answer: () => answer() }
}

/** The app's next proof is given only after `ms`. */
function slowNextProof(ms: number): void {
  const hosted = host as unknown as { prove: (...args: unknown[]) => void }
  const prove = hosted.prove.bind(host)
  vi.spyOn(hosted, "prove").mockImplementationOnce((...args) => void setTimeout(() => prove(...args), ms))
}

describe("McpLauncher and an app that is slow, or a call given up", () => {
  it("fails only the call whose proof is late, and leaves the write that is running", async () => {
    await host.start()
    const client = await connectAgent({ startApp: () => undefined, openProofTimeoutMs: 200 })
    await client.callTool({ name: "server_info", arguments: {} })
    const made = await client.callTool({ name: "workspaces_create", arguments: { name: "Shop" } })
    const { workspaceId } = JSON.parse(text(made)) as { workspaceId: string }
    const write = holdCalls("projects")
    const running = client.callTool({ name: "projects_create", arguments: { workspaceId, name: "Held" } })
    await expect.poll(write.reached).toBe(1)
    const sessions = vi.spyOn(host as unknown as { handleSessionRequest: () => void }, "handleSessionRequest")
    slowNextProof(600)

    const late = await client.callTool({ name: "workspaces_list", arguments: {} })
    write.release()
    const written = await running

    expect(late.isError).toBe(true)
    expect(text(late)).toMatch(/did not answer on port \d+ within 0\.2 seconds, so this call was not sent/)
    expect(sessions).not.toHaveBeenCalled()
    expect(written.isError, text(written)).toBeFalsy()
  })

  it("allows 30 seconds for a proof on an open session", async () => {
    await host.start()
    const client = await connectAgent({ startApp: () => undefined })
    const call = (): Promise<unknown> => client.callTool({ name: "server_info", arguments: {} })
    await call()
    // Made-up time for the timers only; the connections stay real.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    try {
      const slow = holdNextProof()
      const answered = call()
      await slow.asked
      await vi.advanceTimersByTimeAsync(29_000)
      slow.answer()
      expect(await answered).not.toMatchObject({ isError: true })

      const never = holdNextProof()
      const failed = call()
      await never.asked
      await vi.advanceTimersByTimeAsync(30_000)
      expect(text(await failed)).toContain("within 30 seconds")
    } finally {
      vi.useRealTimers()
    }
  })

  it("keeps the warning on a write whose session another call gave up", async () => {
    await host.start()
    const client = await connectAgent({ startApp: () => undefined })
    const made = await client.callTool({ name: "workspaces_create", arguments: { name: "Shop" } })
    const { workspaceId } = JSON.parse(text(made)) as { workspaceId: string }
    const write = holdCalls("projects")
    const running = client.callTool({ name: "projects_create", arguments: { workspaceId, name: "Held" } })
    await expect.poll(write.reached).toBe(1)

    await host.regenerateToken()
    await client.callTool({ name: "workspaces_list", arguments: {} })
    const written = await running
    write.release()

    expect(text(written)).toContain("it may or may not have run")
  })

  it("leaves a session whose proof is late once the app has moved", async () => {
    await host.start()
    const client = await connectAgent({ startApp: () => undefined, openProofTimeoutMs: 200 })
    await client.callTool({ name: "server_info", arguments: {} })
    const { port } = host.getConfig()!
    await host.stop()
    await otherProgram(() => undefined, port)
    // The app finds its port taken, picks another and records it.
    await host.start()

    await client.callTool({ name: "server_info", arguments: {} })
    const result = await client.callTool({ name: "server_info", arguments: {} })

    expect(result.isError, text(result)).toBeFalsy()
    expect(host.getConfig()!.port).not.toBe(port)
  })

  it("does not begin again for a read it gave up on closing", async () => {
    await host.start()
    const startApp = vi.fn()
    const client = await connectAgent({ startApp })
    await client.callTool({ name: "server_info", arguments: {} })
    const sessions = vi.spyOn(host as unknown as { handleInitialize: () => void }, "handleInitialize")
    const read = holdCalls("workspaces")
    void client.callTool({ name: "workspaces_list", arguments: {} }).catch(() => undefined)
    await expect.poll(read.reached).toBe(1)

    await launcher!.close()
    await new Promise((resolve) => setTimeout(resolve, 500))
    read.release()

    expect(sessions).not.toHaveBeenCalled()
    expect(host.getSessionCount()).toBe(0)
    expect(startApp).not.toHaveBeenCalled()
  })

  it("gives up on an app that never answers its initialize", async () => {
    await appRanBefore()
    await otherProgram((req, res) => void (req.url!.startsWith("/mcp/proof") ? res.end(rightProof(req)) : undefined))
    const client = await connectAgent({ startApp: () => undefined, requestTimeoutMs: 200 })

    const result = await client.callTool({ name: "server_info", arguments: {} })

    expect(text(result)).toBe("APIWeave did not answer within 0.2 seconds.")
  })

  it("closes although the app never answers the goodbye", async () => {
    await host.start()
    const client = await connectAgent({ startApp: () => undefined, requestTimeoutMs: 200 })
    await client.callTool({ name: "server_info", arguments: {} })
    vi.spyOn(host as unknown as { handleSessionStream: () => Promise<void> }, "handleSessionStream").mockImplementation(
      () => new Promise(() => undefined),
    )

    await expect(launcher!.close()).resolves.toBeUndefined()
  })
})

describe("McpHost's proof", () => {
  interface Answer {
    status: number
    body: unknown
    /** The port the question was asked from. */
    from: number
  }

  async function ask(port: number, nonce: string, headers: Record<string, string> = {}): Promise<Answer> {
    return new Promise((resolve, reject) => {
      http
        .get(`http://127.0.0.1:${port}/mcp/proof?nonce=${nonce}`, { headers, agent: false }, (res) => {
          const from = res.socket.localPort!
          let body = ""
          res.on("data", (chunk) => (body += String(chunk)))
          res.on("end", () => resolve({ status: res.statusCode!, body: JSON.parse(body), from }))
        })
        .on("error", reject)
    })
  }

  it("needs no token, covers both ends of the connection, and answers only this computer's own names", async () => {
    const { token, port } = await host.start()
    const nonce = randomBytes(32).toString("hex")

    const { status, body, from } = await ask(port, nonce)
    const said = `apiweave-mcp-proof-v2\n["${nonce}",${port},"127.0.0.1",${from}]`
    expect({ status, body }).toEqual({ status: 200, body: { proof: createHmac("sha256", token).update(said).digest("hex") } })
    expect((await ask(port, nonce, { host: "elsewhere.example" })).status).toBe(403)
    expect((await ask(port, nonce, { origin: "http://elsewhere.example" })).status).toBe(403)
    for (const wrong of ["", nonce.slice(2), `${nonce}00`, nonce.repeat(100), "z".repeat(64)]) {
      expect((await ask(port, wrong)).status, `${wrong.length} characters`).toBe(400)
    }
  })
})
