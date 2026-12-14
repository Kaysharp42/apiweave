import fs from "node:fs"
import https from "node:https"
import os from "node:os"
import path from "node:path"
import type { AddressInfo } from "node:net"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { WebSocketServer } from "ws"
import { EXIT_FAILED, EXIT_PASSED, runCli } from "../cli"
import { fixture, fixturePath } from "../../runner/__tests__/network_test_servers"
import { startGrpcServer, TEST_PROTO_FILES, type TestGrpcServer } from "../../runner/__tests__/grpc_test_server"

/**
 * `--insecure` means one thing for a run: no TLS certificate verification,
 * whatever the node type. HTTP, SSE and browser steps already had it; these
 * are the WebSocket and gRPC nodes, against servers signed by the test CA,
 * which no client trusts.
 */

let secureServer: https.Server
let sockets: WebSocketServer
let wssUrl: string
let grpc: TestGrpcServer
let dir: string

beforeAll(async () => {
  secureServer = https.createServer({ cert: fixture("server.pem"), key: fixture("server.key") })
  sockets = new WebSocketServer({ server: secureServer })
  sockets.on("connection", (socket) => socket.send("hello"))
  await new Promise<void>((resolve) => secureServer.listen(0, "127.0.0.1", resolve))
  wssUrl = `wss://127.0.0.1:${(secureServer.address() as AddressInfo).port}`
  grpc = await startGrpcServer({ tls: { requireClientCert: false } })
})

afterAll(async () => {
  for (const client of sockets.clients) client.terminate()
  await new Promise<void>((resolve) => sockets.close(() => resolve()))
  secureServer.closeAllConnections()
  await new Promise<void>((resolve) => secureServer.close(() => resolve()))
  await grpc.close()
})

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-cli-insecure-"))
})

function writeWorkflow(type: "websocket" | "grpc"): string {
  const nodes = [
    { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
    {
      nodeId: "call",
      type,
      label: `${type} call`,
      position: { x: 0, y: 0 },
      config: type === "websocket"
        ? { url: wssUrl, maxMessages: 1, timeout: 5 }
        : { target: grpc.target, tls: true, schemaSource: "proto", protoFiles: TEST_PROTO_FILES, service: "shop.Orders", method: "GetOrder", message: '{"order_id": "o1"}' },
    },
    { nodeId: "end", type: "end", position: { x: 0, y: 0 } },
  ]
  const file = path.join(dir, `${type}.json`)
  fs.writeFileSync(file, JSON.stringify({
    workflow: {
      workflowId: `wf_${type}`,
      name: `Insecure ${type}`,
      description: "",
      nodes,
      edges: [
        { edgeId: "e1", source: "start", target: "call" },
        { edgeId: "e2", source: "call", target: "end", ...(type === "websocket" ? { sourceHandle: "complete" } : {}) },
      ],
      variables: {},
      tags: [],
      selectedEnvironmentId: null,
    },
  }))
  return file
}

async function run(argv: readonly string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  let stdout = ""
  let stderr = ""
  const code = await runCli(argv, {
    env: {},
    cwd: dir,
    stdout: { write: (text: string) => (stdout += text) },
    stderr: { write: (text: string) => (stderr += text) },
  })
  return { code, stdout, stderr }
}

describe("apiweave run --insecure on WebSocket and gRPC nodes", () => {
  it("connects a WebSocket to a self-signed server only when its CA is trusted or the flag is given", async () => {
    const file = writeWorkflow("websocket")

    const refused = await run(["run", file])
    expect(refused.code).toBe(EXIT_FAILED)
    expect(refused.stdout).toMatch(/✖ websocket call/)

    // Trusting that CA makes the same call pass, so the certificate is the only obstacle.
    const trusted = await run(["run", file, "--ca-cert", fixturePath("ca.pem")])
    expect(trusted.code).toBe(EXIT_PASSED)

    const passed = await run(["run", file, "--insecure"])
    expect(passed.code).toBe(EXIT_PASSED)
    expect(passed.stdout).toContain("✔ websocket call")
  })

  it("calls a TLS gRPC server with an untrusted certificate only when its CA is trusted or the flag is given", { timeout: 20_000 }, async () => {
    const file = writeWorkflow("grpc")

    const refused = await run(["run", file])
    expect(refused.code).toBe(EXIT_FAILED)
    expect(refused.stdout).toMatch(/✖ grpc call/)

    const trusted = await run(["run", file, "--ca-cert", fixturePath("ca.pem")])
    expect(trusted.code).toBe(EXIT_PASSED)

    const passed = await run(["run", file, "--insecure"])
    expect(passed.code).toBe(EXIT_PASSED)
    expect(passed.stdout).toContain("✔ grpc call")
  })
})
