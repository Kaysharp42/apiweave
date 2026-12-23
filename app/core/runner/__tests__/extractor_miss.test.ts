import { describe, expect, it } from "vitest"
import { WorkflowExecutor, type WorkflowGraph } from "../executor"
import { DynamicFunctions } from "../dynamic_functions"
import { SafeHttp } from "../safe_http"
import { FixedClockProvider, SeededRandomProvider } from "../harness/providers"

/** What a step does when an extractor finds no value: warn by default, fail when `extractorMiss` says so. */

async function run(
  config: Record<string, unknown>,
  responses: readonly { readonly status?: number; readonly body: unknown }[],
  variables: Record<string, unknown> = {},
) {
  let sent = 0
  const fetchImpl = async (): Promise<Response> => {
    const next = responses[Math.min(sent++, responses.length - 1)]!
    return new Response(JSON.stringify(next.body), { status: next.status ?? 200, headers: { "content-type": "application/json" } })
  }
  const clock = new FixedClockProvider("2026-01-02T03:04:05.000Z")
  const rng = new SeededRandomProvider("0xDEADBEEF")
  const http = new SafeHttp({ fetchImpl: fetchImpl as never })
  const executor = new WorkflowExecutor({ clock, rng, http, functions: new DynamicFunctions(clock, rng) })
  const graph: WorkflowGraph = {
    nodes: [
      { nodeId: "start", type: "start" },
      { nodeId: "http_1", type: "http-request", config: { method: "GET", url: "http://localhost/item", ...config } },
      { nodeId: "end", type: "end" },
    ],
    edges: [
      { edgeId: "e1", source: "start", target: "http_1" },
      { edgeId: "e2", source: "http_1", target: "end" },
    ],
    variables,
  }
  const outcome = await executor.executeWorkflow(graph)
  return { outcome, step: outcome.results.find((result) => result.nodeId === "http_1")! }
}

const token = { extractors: { token: "response.body.access_token" } }

describe("WorkflowExecutor — an extractor that finds no value", () => {
  it("passes by default, records the miss and keeps an earlier value", async () => {
    const { outcome, step } = await run(
      { extractors: { token: "response.body.access_token", fresh: "response.body.other" } },
      [{ body: {} }],
      { token: "seeded" },
    )
    expect(outcome.status).toBe("passed")
    expect(step.status).toBe("passed")
    expect(step.extractorOutcomes).toMatchObject([
      { variableName: "token", matched: false, keptEarlierValue: true },
      { variableName: "fresh", matched: false, keptEarlierValue: false },
    ])
  })

  it("fails the step with names and paths and no values when extractorMiss is fail", async () => {
    const { outcome, step } = await run(
      { extractorMiss: "fail", extractors: { token: "response.body.access_token", a: "response.body.a", b: "response.body.b" } },
      [{ body: { private: "s3cr3t" } }],
      { token: "old-s3cr3t" },
    )
    expect(outcome.status).toBe("failed")
    expect(step.status).toBe("failed")
    expect(step.error).toBe("Extractor found no value: token (response.body.access_token) (+2 more)")
  })

  it("counts null and an empty string as values", async () => {
    const { step } = await run(
      { extractorMiss: "fail", extractors: { none: "response.body.none", empty: "response.body.empty" } },
      [{ body: { none: null, empty: "" } }],
    )
    expect(step.status).toBe("passed")
    expect(step.extractorOutcomes).toMatchObject([{ matched: true }, { matched: true }])
  })

  it("applies fail once, after the retries, and keeps a failed request's own error", async () => {
    const retry = {
      maxAttempts: 3,
      intervalMs: 0,
      until: [{ source: "prev", path: "response.body.done", operator: "equals", expectedValue: true }],
    }
    const polled = await run({ ...token, extractorMiss: "fail", retry }, [{ body: {} }, { body: { done: true, access_token: "t" } }])
    expect(polled.step.status).toBe("passed")
    expect(polled.step.attempts).toHaveLength(2)

    const broken = await run({ ...token, extractorMiss: "fail" }, [{ status: 500, body: {} }])
    expect(broken.step.status).toBe("failed")
    expect(broken.step.error ?? "").not.toMatch(/Extractor/)
  })
})
