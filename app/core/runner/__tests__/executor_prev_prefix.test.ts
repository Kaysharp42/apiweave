import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createServer, type IncomingHttpHeaders, type Server } from "node:http"
import { WorkflowExecutor, type ResolvedSubWorkflow, type WorkflowGraph, type WorkflowNode } from "../executor"
import { DynamicFunctions } from "../dynamic_functions"
import { SafeHttp } from "../safe_http"
import { FixedClockProvider, SeededRandomProvider } from "../harness/providers"

function makeDeps() {
  const clock = new FixedClockProvider("2026-01-02T03:04:05.000Z")
  const rng = new SeededRandomProvider("0xDEADBEEF")
  return { clock, rng, http: new SafeHttp(), functions: new DynamicFunctions(clock, rng) }
}

const echoChild: ResolvedSubWorkflow = {
  name: "Echo",
  nodes: [
    { nodeId: "start", type: "start" },
    { nodeId: "end", type: "end" },
  ],
  edges: [{ edgeId: "e1", source: "start", target: "end" }],
}

/**
 * `{{prev.…}}` names the previous result; `{{preview.…}}` names the node whose
 * id is `preview`. Both begin with "prev", and only the first is `prev`.
 */
describe("a node id that begins with prev", () => {
  let server: Server
  let base: string
  const seenHeaders: IncomingHttpHeaders[] = []

  beforeEach(async () => {
    seenHeaders.length = 0
    server = createServer((request, response) => {
      seenHeaders.push(request.headers)
      response.writeHead(200, { "content-type": "application/json" })
      // `preview` reads [1, 2, 3]; the node between it and the reader answers
      // something else, so a reader that fell back to `prev` would see ["other"].
      response.end(JSON.stringify({ items: request.url === "/preview" ? [1, 2, 3] : ["other"] }))
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  })

  afterEach(() => {
    server.close()
  })

  /** start → preview → between → reader → end */
  function graph(reader: WorkflowNode): WorkflowGraph {
    return {
      nodes: [
        { nodeId: "start", type: "start" },
        { nodeId: "preview", type: "http-request", config: { method: "GET", url: `${base}/preview` } },
        { nodeId: "between", type: "http-request", config: { method: "GET", url: `${base}/between` } },
        reader,
        { nodeId: "end", type: "end" },
      ],
      edges: [
        { edgeId: "e1", source: "start", target: "preview" },
        { edgeId: "e2", source: "preview", target: "between" },
        { edgeId: "e3", source: "between", target: reader.nodeId },
        { edgeId: "e4", source: reader.nodeId, target: "end" },
      ],
    }
  }

  function run(workflow: WorkflowGraph) {
    return new WorkflowExecutor({ ...makeDeps(), resolveWorkflow: () => echoChild }).executeWorkflow(workflow)
  }

  it("reads forEach.items from that node", async () => {
    const output = await run(graph({
      nodeId: "reader",
      type: "workflow",
      config: {
        targetWorkflowId: "child",
        outputMapping: { echoed: "item" },
        forEach: { items: "{{preview.response.body.items}}", itemVariable: "item" },
      },
    }))

    expect(output.status).toBe("passed")
    expect(output.extractedVariables["echoed"]).toEqual([1, 2, 3])
  })

  it("passes a single-placeholder inputMapping from that node as its raw value", async () => {
    const output = await run(graph({
      nodeId: "reader",
      type: "workflow",
      config: {
        targetWorkflowId: "child",
        inputMapping: { items: "{{preview.response.body.items}}" },
        outputMapping: { echoed: "items" },
      },
    }))

    expect(output.status).toBe("passed")
    expect(output.extractedVariables["echoed"]).toEqual([1, 2, 3])
  })

  it("substitutes that node's value into text", async () => {
    const output = await run(graph({
      nodeId: "reader",
      type: "http-request",
      config: {
        method: "GET",
        url: `${base}/reader`,
        headers: [{ key: "X-First", value: "{{preview.response.body.items[0]}}" }],
      },
    }))

    expect(output.status).toBe("passed")
    expect(seenHeaders[2]?.["x-first"]).toBe("1")
  })

  it("still reads {{prev.…}} as the previous result", async () => {
    const output = await run(graph({
      nodeId: "reader",
      type: "workflow",
      config: {
        targetWorkflowId: "child",
        inputMapping: { items: "{{prev.response.body.items}}" },
        outputMapping: { echoed: "items" },
      },
    }))

    expect(output.extractedVariables["echoed"]).toEqual(["other"])
  })
})
