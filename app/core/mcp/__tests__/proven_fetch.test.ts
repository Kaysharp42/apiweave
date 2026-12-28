import { afterEach, describe, expect, it } from "vitest"
import http from "node:http"
import net, { type AddressInfo } from "node:net"
import { mcpProof } from "../launcher/contract"
import { LateProof, provenFetch, Unproven } from "../launcher/proven_fetch"

const TOKEN = "the-token"
const servers: net.Server[] = []
const connections: net.Socket[] = []

afterEach(() => {
  for (const socket of connections.splice(0)) socket.destroy()
  for (const server of servers.splice(0)) server.close()
})

/** A server that keeps count of its connections and of every byte each was sent. */
async function serve(answer: http.RequestListener): Promise<{ url: string; received: string[]; open: () => number }> {
  const server = http.createServer(answer)
  const received: string[] = []
  let open = 0
  server.on("connection", (socket) => {
    const at = received.push("") - 1
    open += 1
    connections.push(socket)
    socket.on("data", (chunk) => (received[at] += String(chunk)))
    socket.on("close", () => (open -= 1))
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`, received, open: () => open }
}

function nonceOf(req: http.IncomingMessage): string {
  return new URL(req.url!, "http://app").searchParams.get("nonce")!
}

function proofFor(req: http.IncomingMessage): string {
  const { localPort, remoteAddress, remotePort } = req.socket
  return JSON.stringify({ proof: mcpProof(TOKEN, nonceOf(req), localPort!, { address: remoteAddress!, port: remotePort! }) })
}

/** Answers like the app: a proof when asked for one, `status` for anything else. */
function app(status = 200): http.RequestListener {
  return (req, res) => {
    if (req.url!.startsWith("/mcp/proof")) return void res.end(proofFor(req))
    res.writeHead(status).end("done")
  }
}

describe("provenFetch", () => {
  it("sends nothing over another connection than the one that was proved", async () => {
    const { url, received } = await serve((req, res) => void res.writeHead(200, { connection: "close" }).end(proofFor(req)))

    await expect(provenFetch(TOKEN)(url, { method: "POST", body: "the call" })).rejects.toThrow(Unproven)

    // A second connection may be opened; it is given nothing.
    expect(received[0]).toContain("GET /mcp/proof")
    expect(received.slice(1).join("")).toBe("")
  })

  it("asks with a new nonce every time", async () => {
    const nonces: string[] = []
    const answer = app()
    const { url } = await serve((req, res) => {
      if (req.url!.startsWith("/mcp/proof")) nonces.push(nonceOf(req))
      answer(req, res)
    })

    await (await provenFetch(TOKEN)(url)).text()
    await (await provenFetch(TOKEN)(url)).text()

    expect(new Set(nonces).size).toBe(2)
  })

  it("allows the limit for the whole proof, not for its beginning", async () => {
    const { url } = await serve((req, res) => {
      res.writeHead(200)
      const proof = proofFor(req)
      let sent = 0
      const drip = setInterval(() => {
        res.write(proof[sent++])
        if (sent === proof.length) res.end(void clearInterval(drip))
      }, 50)
      res.on("close", () => clearInterval(drip))
    })

    await expect(provenFetch(TOKEN, () => 300)(url)).rejects.toThrow(LateProof)
  })

  it.each([
    ["an answered request", app()],
    ["a refused proof", ((_, res) => res.end("{}")) as http.RequestListener],
  ])("leaves no connection open after %s", async (_, answer) => {
    const { url, open } = await serve(answer)

    await provenFetch(TOKEN)(url)
      .then((response) => response.text())
      .catch(() => undefined)

    // Well before the server would close an idle one itself, after 5 seconds.
    await expect.poll(open, { timeout: 2_000 }).toBe(0)
  })

  it("tells nobody listening from a wrong answer", async () => {
    const { url } = await serve((_, res) => res.end("{}"))
    const closed = "http://127.0.0.1:2/mcp"

    await expect(provenFetch(TOKEN)(url)).rejects.toThrow(Unproven)
    await expect(provenFetch(TOKEN)(closed)).rejects.toMatchObject({ cause: { code: "ECONNREFUSED" } })
  })

  it("rejects with the reason its caller gave it up with", async () => {
    const { url } = await serve(() => undefined)
    const caller = new AbortController()
    const call = provenFetch(TOKEN)(url, { signal: caller.signal })
    setTimeout(() => caller.abort(), 50)
    const error: unknown = await call.catch((reason: unknown) => reason)

    expect(error).toBe(caller.signal.reason)
  })

  it("fails the call, and no more, on a status no answer can have", async () => {
    const { url } = await serve(app(999))

    await expect(provenFetch(TOKEN)(url)).rejects.toThrow("fetch failed")
  })
})
