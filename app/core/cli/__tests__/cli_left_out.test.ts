import fs from "node:fs"
import http from "node:http"
import os from "node:os"
import path from "node:path"
import type { AddressInfo } from "node:net"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { runCli } from "../cli"

let server: http.Server
let url: string
let dir: string

beforeAll(async () => {
  server = http.createServer((_request, response) => {
    response.writeHead(200, { "content-type": "application/json" }).end("{}")
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-cli-left-out-"))
})

afterAll(async () => {
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
  fs.rmSync(dir, { recursive: true, force: true })
})

async function run(file: string): Promise<{ code: number; stdout: string; stderr: string }> {
  let stdout = ""
  let stderr = ""
  const code = await runCli(["run", file], {
    env: {},
    cwd: dir,
    stdout: { write: (text: string) => (stdout += text), isTTY: false },
    stderr: { write: (text: string) => (stderr += text) },
  })
  return { code, stdout, stderr }
}

function writeWorkflow(name: string, label: string): string {
  const workflow = {
    workflowId: "wf_garden",
    name,
    description: "",
    nodes: [
      { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
      { nodeId: "end", type: "end", position: { x: 400, y: 0 } },
      {
        nodeId: "request",
        type: "http-request",
        label,
        position: { x: 200, y: 0 },
        config: { method: "GET", url },
      },
    ],
    edges: [{ edgeId: "line", source: "start", target: "end" }],
    variables: {},
    tags: [],
    selectedEnvironmentId: null,
  }
  fs.writeFileSync(path.join(dir, "workflow.json"), JSON.stringify({ workflow }))
  return "workflow.json"
}

describe("apiweave run and steps left out of Start", () => {
  it("warns on stderr and still exits 0", async () => {
    const result = await run(writeWorkflow("Garden", "GET request"));

    expect(result.stderr).toBe(
      "Warning: Garden: 1 step is not connected and does not run: GET request\n",
    )
    expect(result.code).toBe(0)
  })

  it("makes the workflow and step names safe for a CI log", async () => {
    const result = await run(
      writeWorkflow("Garden\n::warning title=x::y", "GET\n##vso[x]"),
    );

    expect(result.stderr).not.toMatch(/^::warning/m)
    expect(result.stderr).not.toMatch(/^##vso/m)
    expect(result.code).toBe(0)
  })
})
