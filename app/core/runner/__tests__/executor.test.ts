import { describe, expect, it } from "vitest"
import { WorkflowExecutor, type ExecutorOutput, type ExecutorProgressEvent, type ResolvedSubWorkflow, type WorkflowGraph } from "../executor"
import { DynamicFunctions } from "../dynamic_functions"
import { SafeHttp } from "../safe_http"
import { FixedClockProvider, SeededRandomProvider } from "../harness/providers"

function makeDeps(overrides: { baseUrl?: string; secrets?: Record<string, string> } = {}) {
  const clock = new FixedClockProvider("2026-01-02T03:04:05.000Z")
  const rng = new SeededRandomProvider("0xDEADBEEF")
  const http = new SafeHttp()
  const functions = new DynamicFunctions(clock, rng)
  return {
    clock,
    rng,
    http,
    functions,
    baseUrl: overrides.baseUrl,
    secrets: overrides.secrets,
  }
}

describe("WorkflowExecutor", () => {
  describe("start and end nodes", () => {
    it("marks start and end as passed", async () => {
      const workflow: WorkflowGraph = {
        nodes: [
          { nodeId: "start", type: "start" },
          { nodeId: "end", type: "end" },
        ],
        edges: [{ edgeId: "e1", source: "start", target: "end" }],
      }
      const executor = new WorkflowExecutor(makeDeps())
      const output = await executor.executeWorkflow(workflow)
      expect(output.status).toBe("passed")
      expect(output.nodeStatuses["start"]).toBe("passed")
      expect(output.nodeStatuses["end"]).toBe("passed")
    })
  })

  describe("stopping at a node", () => {
    // Start → a → b → End, and a step nothing leads to from Start.
    const workflow: WorkflowGraph = {
      nodes: [
        { nodeId: "start", type: "start" },
        { nodeId: "a", type: "delay", config: { duration: 0 } },
        { nodeId: "b", type: "delay", config: { duration: 0 } },
        { nodeId: "loose", type: "delay", label: "Loose step", config: { duration: 0 } },
        { nodeId: "end", type: "end" },
      ],
      edges: [
        { edgeId: "e1", source: "start", target: "a" },
        { edgeId: "e2", source: "a", target: "b" },
        { edgeId: "e3", source: "b", target: "end" },
      ],
    }

    it("passes when it gets there, before the node or after it", async () => {
      const before = await new WorkflowExecutor(makeDeps()).executeWorkflow(workflow, { stopBeforeNodeId: "b" })
      expect(before.status).toBe("passed")
      expect(before.nodeStatuses["b"]).toBeUndefined()
      const after = await new WorkflowExecutor(makeDeps()).executeWorkflow(workflow, { stopAfterNodeId: "a" })
      expect(after.status).toBe("passed")
      expect(after.nodeStatuses["a"]).toBe("passed")
      expect(after.nodeStatuses["b"]).toBeUndefined()
    })

    it.each([["stopBeforeNodeId"], ["stopAfterNodeId"]] as const)(
      "fails, naming the node, when the run ends without reaching it (%s)",
      async (option) => {
        const output = await new WorkflowExecutor(makeDeps()).executeWorkflow(workflow, { [option]: "loose" })
        expect(output.status).toBe("failed")
        expect(output.failureMessage).toBe("The run ended without reaching Loose step, where it was to stop: nothing that ran leads to it")
      },
    )
  })

  describe("variable substitution", () => {
    it("substitutes workflow variables", async () => {
      const workflow: WorkflowGraph = {
        nodes: [
          { nodeId: "start", type: "start" },
          { nodeId: "end", type: "end" },
        ],
        edges: [{ edgeId: "e1", source: "start", target: "end" }],
        variables: { token: "abc123" },
      }
      const executor = new WorkflowExecutor(makeDeps())
      const output = await executor.executeWorkflow(workflow)
      expect(output.extractedVariables["token"]).toBe("abc123")
    })

    it("substitutes secrets", async () => {
      const workflow: WorkflowGraph = {
        nodes: [
          { nodeId: "start", type: "start" },
          { nodeId: "end", type: "end" },
        ],
        edges: [{ edgeId: "e1", source: "start", target: "end" }],
      }
      const executor = new WorkflowExecutor(makeDeps({ secrets: { apiKey: "secret-value" } }))
      // Secrets are substituted during HTTP request execution, tested in HTTP tests
      const output = await executor.executeWorkflow(workflow)
      expect(output.status).toBe("passed")
    })

    // Regression: an unresolved `{{env.*}}`/`{{variables.*}}` placeholder is left
    // in the request verbatim — commonly surfacing as a 401 that reads like bad
    // credentials. It must be reported per node so the run result names which
    // reference never resolved (env not selected, variable never produced).
    it("reports unresolved placeholder references per HTTP request node", async () => {
      const { createServer } = await import("node:http")
      const server = createServer((_request, response) => {
        response.statusCode = 401
        response.end("{}")
      })
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = (server.address() as { port: number }).port
      try {
        const workflow: WorkflowGraph = {
          nodes: [
            { nodeId: "start", type: "start" },
            {
              nodeId: "http_1",
              type: "http-request",
              config: {
                method: "POST",
                url: `http://127.0.0.1:${port}/login`,
                headers: [
                  { key: "Authorization", value: "Bearer {{variables.token}}" },
                  { key: "X-Tenant", value: "acme" },
                ],
                body: '{"email":"{{env.EMAIL}}","password":"{{env.PASSWORD}}"}',
                bodyType: "json",
              },
            },
            { nodeId: "end", type: "end" },
          ],
          edges: [
            { edgeId: "e1", source: "start", target: "http_1" },
            { edgeId: "e2", source: "http_1", target: "end" },
          ],
        }

        const output = await new WorkflowExecutor(makeDeps()).executeWorkflow(workflow)
        const result = output.results.find((r) => r.nodeId === "http_1")
        expect((result?.response as { statusCode?: number } | undefined)?.statusCode).toBe(401)
        expect(result?.unresolvedPlaceholders).toEqual(["variables.token", "env.EMAIL", "env.PASSWORD"])
      } finally {
        server.close()
      }
    })

    it("leaves an empty scope path as written instead of substituting the whole scope", async () => {
      const { createServer } = await import("node:http")
      const seen: Record<string, string | string[] | undefined> = {}
      const server = createServer((request, response) => {
        Object.assign(seen, request.headers)
        response.end("{}")
      })
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = (server.address() as { port: number }).port
      try {
        const workflow: WorkflowGraph = {
          nodes: [
            { nodeId: "start", type: "start" },
            {
              nodeId: "http_1",
              type: "http-request",
              config: {
                method: "GET",
                url: `http://127.0.0.1:${port}/`,
                headers: [
                  { key: "X-Vars", value: "{{variables.}}" },
                  { key: "X-Env", value: "{{env.}}" },
                  { key: "X-Data", value: "{{data.}}" },
                  { key: "X-Index", value: "{{variables.[0]}}" },
                ],
              },
            },
            { nodeId: "end", type: "end" },
          ],
          edges: [
            { edgeId: "e1", source: "start", target: "http_1" },
            { edgeId: "e2", source: "http_1", target: "end" },
          ],
          variables: { a: "x" },
        }

        const output = await new WorkflowExecutor({
          ...makeDeps(),
          environmentVariables: { B: "y" },
          data: { c: "z" },
        }).executeWorkflow(workflow)

        expect(output.status).toBe("passed")
        expect(seen["x-vars"]).toBe("{{variables.}}")
        expect(seen["x-env"]).toBe("{{env.}}")
        expect(seen["x-data"]).toBe("{{data.}}")
        expect(seen["x-index"]).toBe("{{variables.[0]}}")
      } finally {
        server.close()
      }
    })

    it("substitutes a data-driven run's row as {{data.<column>}}", async () => {
      const { createServer } = await import("node:http")
      const seen: { url: string; user: string; body: string }[] = []
      const server = createServer((request, response) => {
        let body = ""
        request.on("data", (chunk: Buffer) => (body += chunk.toString()))
        request.on("end", () => {
          seen.push({ url: request.url ?? "", user: String(request.headers["x-user"]), body })
          response.end("{}")
        })
      })
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = (server.address() as { port: number }).port
      try {
        const workflow: WorkflowGraph = {
          nodes: [
            { nodeId: "start", type: "start" },
            {
              nodeId: "http_1",
              type: "http-request",
              config: {
                method: "POST",
                url: `http://127.0.0.1:${port}/users/{{data.id}}`,
                headers: [{ key: "X-User", value: "{{data.user}}" }],
                body: '{"id":{{data.id}},"name":"{{data.user}}","address":{{data.address}},"note":"{{data.missing}}"}',
                bodyType: "json",
              },
            },
            { nodeId: "end", type: "end" },
          ],
          edges: [
            { edgeId: "e1", source: "start", target: "http_1" },
            { edgeId: "e2", source: "http_1", target: "end" },
          ],
        }
        const data = { id: 7, user: 'ann "a"', address: { city: "Oslo" } }

        const output = await new WorkflowExecutor({ ...makeDeps(), data }).executeWorkflow(workflow)

        expect(seen).toEqual([
          {
            url: "/users/7",
            user: 'ann "a"',
            body: '{"id":7,"name":"ann \\"a\\"","address":{"city":"Oslo"},"note":"{{data.missing}}"}',
          },
        ])
        expect(output.results.find((r) => r.nodeId === "http_1")?.unresolvedPlaceholders).toEqual(["data.missing"])
      } finally {
        server.close()
      }
    })

    it("walks array indexes in variables, env and data placeholders, leaving one past the end unresolved", async () => {
      const { createServer } = await import("node:http")
      const seen: { url: string; brand: string; body: string }[] = []
      const server = createServer((request, response) => {
        let body = ""
        request.on("data", (chunk: Buffer) => (body += chunk.toString()))
        request.on("end", () => {
          seen.push({ url: request.url ?? "", brand: String(request.headers["x-brand"]), body })
          response.end("{}")
        })
      })
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = (server.address() as { port: number }).port
      try {
        const workflow: WorkflowGraph = {
          nodes: [
            { nodeId: "start", type: "start" },
            {
              nodeId: "http_1",
              type: "http-request",
              config: {
                method: "POST",
                url: `http://127.0.0.1:${port}/{{variables.ids[1]}}/{{env.REGIONS[0]}}/{{data.rows[0].code}}`,
                headers: [{ key: "X-Brand", value: "{{variables.cars[0].brand}}" }],
                body: '{"deep":"{{variables.a.b[1].c}}","whole":{{variables.cars[1]}},"past":"{{variables.ids[5]}}"}',
                bodyType: "json",
              },
            },
            { nodeId: "end", type: "end" },
          ],
          edges: [
            { edgeId: "e1", source: "start", target: "http_1" },
            { edgeId: "e2", source: "http_1", target: "end" },
          ],
          variables: {
            ids: ["first", "second"],
            cars: [{ brand: "Northwind" }, { brand: "Southwind", seats: 4 }],
            a: { b: [{ c: "x" }, { c: "y" }] },
          },
        }

        const output = await new WorkflowExecutor({
          ...makeDeps(),
          environmentVariables: { REGIONS: ["north", "south"] },
          data: { rows: [{ code: "r1" }] },
        }).executeWorkflow(workflow)

        expect(seen).toEqual([
          {
            url: "/second/north/r1",
            brand: "Northwind",
            body: '{"deep":"y","whole":{"brand":"Southwind","seats":4},"past":"{{variables.ids[5]}}"}',
          },
        ])
        expect(output.results.find((r) => r.nodeId === "http_1")?.unresolvedPlaceholders).toEqual(["variables.ids[5]"])
      } finally {
        server.close()
      }
    })

    // An unresolved `{{env.BASE_URL}}` in the URL never reaches the network — it
    // fails `validateUrl`'s parse and throws before a response exists, landing in
    // the catch branch rather than the 401 case above. That branch must report
    // the same unresolvedPlaceholders, or this failure mode reads as a bare,
    // unexplained "URL blocked" instead of naming the unresolved reference.
    it("reports unresolved placeholder references when they cause the request to error out", async () => {
      const workflow: WorkflowGraph = {
        nodes: [
          { nodeId: "start", type: "start" },
          {
            nodeId: "http_1",
            type: "http-request",
            config: { method: "GET", url: "{{env.BASE_URL}}/login" },
          },
          { nodeId: "end", type: "end" },
        ],
        edges: [
          { edgeId: "e1", source: "start", target: "http_1" },
          { edgeId: "e2", source: "http_1", target: "end" },
        ],
      }

      const output = await new WorkflowExecutor(makeDeps()).executeWorkflow(workflow)
      const result = output.results.find((r) => r.nodeId === "http_1")
      expect(result?.status).toBe("failed")
      expect(result?.unresolvedPlaceholders).toEqual(["env.BASE_URL"])
    })

    it("fails the node with the function's own error when a dynamic function rejects its argument", async () => {
      const workflow: WorkflowGraph = {
        nodes: [
          { nodeId: "start", type: "start" },
          {
            nodeId: "http_1",
            type: "http-request",
            config: { method: "GET", url: "http://127.0.0.1:1/{{randomString(1000000000)}}" },
          },
        ],
        edges: [{ edgeId: "e1", source: "start", target: "http_1" }],
      }

      const output = await new WorkflowExecutor(makeDeps()).executeWorkflow(workflow)
      expect(output.status).toBe("failed")
      expect(output.results.find((r) => r.nodeId === "http_1")?.error).toContain(
        "randomString(1000000000) exceeds the maximum length of 10000",
      )
    })

    // `prev` (unlike env./variables./secrets.) has no trailing dot of its own — the
    // dot lives in the reference body, e.g. `{{prev.response.body.id}}`. It must be
    // kept as the join separator, not stripped as if it belonged to `env.`/etc.
    // Surrounding whitespace, e.g. `{{ env.EMAIL }}`, must not leak into the name either.
    it("reports a well-formed prev.* name and trims surrounding whitespace", async () => {
      const workflow: WorkflowGraph = {
        nodes: [
          { nodeId: "start", type: "start" },
          {
            nodeId: "http_1",
            type: "http-request",
            config: {
              method: "GET",
              url: "{{env.BASE_URL}}/x",
              headers: [
                { key: "X-Prev", value: "{{prev.response.body.id}}" },
                { key: "X-Env", value: "{{ env.EMAIL }}" },
              ],
            },
          },
          { nodeId: "end", type: "end" },
        ],
        edges: [
          { edgeId: "e1", source: "start", target: "http_1" },
          { edgeId: "e2", source: "http_1", target: "end" },
        ],
      }

      const output = await new WorkflowExecutor(makeDeps()).executeWorkflow(workflow)
      const result = output.results.find((r) => r.nodeId === "http_1")
      expect(result?.unresolvedPlaceholders).toEqual(["env.BASE_URL", "prev.response.body.id", "env.EMAIL"])
    })
  })

  describe("assertion nodes", () => {
    it("evaluates passing assertion", async () => {
      const workflow: WorkflowGraph = {
        nodes: [
          { nodeId: "start", type: "start" },
          { nodeId: "prev_node", type: "http-request" },
          {
            nodeId: "assert1",
            type: "assertion",
            config: { path: "body.value", operator: "equals", expected: 42, source: "prev" },
          },
          { nodeId: "end", type: "end" },
        ],
        edges: [
          { edgeId: "e1", source: "start", target: "assert1" },
          { edgeId: "e2", source: "assert1", target: "end" },
          { edgeId: "e3", source: "prev_node", target: "assert1" },
        ],
      }
      const executor = new WorkflowExecutor(makeDeps())
      // Pre-populate a result for the assertion to evaluate
      ;(executor as unknown as { results: Map<string, unknown> }).results.set("prev_node", {
        type: "http-request",
        body: { value: 42 },
      })
      const output = await executor.executeWorkflow(workflow)
      expect(output.nodeStatuses["assert1"]).toBe("passed")
    })

    it("evaluates failing assertion", async () => {
      const workflow: WorkflowGraph = {
        nodes: [
          { nodeId: "start", type: "start" },
          { nodeId: "prev_node", type: "http-request" },
          {
            nodeId: "assert1",
            type: "assertion",
            config: { path: "body.value", operator: "equals", expected: 99, source: "prev" },
          },
        ],
        edges: [
          { edgeId: "e1", source: "start", target: "assert1" },
          { edgeId: "e2", source: "prev_node", target: "assert1" },
        ],
      }
      const executor = new WorkflowExecutor(makeDeps())
      ;(executor as unknown as { results: Map<string, unknown> }).results.set("prev_node", {
        type: "http-request",
        body: { value: 42 },
      })
      const output = await executor.executeWorkflow(workflow)
      expect(output.nodeStatuses["assert1"]).toBe("failed")
    })

    it("evaluates a header-source assertion case-insensitively", async () => {
      const workflow: WorkflowGraph = {
        nodes: [
          { nodeId: "start", type: "start" },
          { nodeId: "prev_node", type: "http-request" },
          {
            nodeId: "assert1",
            type: "assertion",
            config: { path: "Content-Type", operator: "contains", expected: "json", source: "headers" },
          },
        ],
        edges: [
          { edgeId: "e1", source: "start", target: "assert1" },
          { edgeId: "e2", source: "prev_node", target: "assert1" },
        ],
      }
      const executor = new WorkflowExecutor(makeDeps())
      ;(executor as unknown as { results: Map<string, unknown> }).results.set("prev_node", {
        type: "http-request",
        headers: { "content-type": "application/json" },
      })
      const output = await executor.executeWorkflow(workflow)
      expect(output.nodeStatuses["assert1"]).toBe("passed")
    })

    it("evaluates a cookie-source assertion from Set-Cookie", async () => {
      const workflow: WorkflowGraph = {
        nodes: [
          { nodeId: "start", type: "start" },
          { nodeId: "prev_node", type: "http-request" },
          {
            nodeId: "assert1",
            type: "assertion",
            config: { path: "session", operator: "equals", expected: "abc", source: "cookies" },
          },
        ],
        edges: [
          { edgeId: "e1", source: "start", target: "assert1" },
          { edgeId: "e2", source: "prev_node", target: "assert1" },
        ],
      }
      const executor = new WorkflowExecutor(makeDeps())
      ;(executor as unknown as { results: Map<string, unknown> }).results.set("prev_node", {
        type: "http-request",
        headers: { "set-cookie": "session=abc; Path=/; HttpOnly\ntheme=dark; Path=/" },
      })
      const output = await executor.executeWorkflow(workflow)
      expect(output.nodeStatuses["assert1"]).toBe("passed")
    })

    it("keeps every Set-Cookie header of a real response, so any cookie can be asserted", async () => {
      const { createServer } = await import("node:http")
      const server = createServer((_request, response) => {
        response.setHeader("Set-Cookie", [
          "session=abc; Expires=Wed, 21 Oct 2037 07:28:00 GMT; Path=/; HttpOnly",
          "theme=dark; Path=/",
          "csrf=xyz",
        ])
        response.end("{}")
      })
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = (server.address() as { port: number }).port
      try {
        const cookieAssertion = (path: string, expectedValue: string) => ({ source: "cookies", path, operator: "equals", expectedValue })
        const workflow: WorkflowGraph = {
          nodes: [
            { nodeId: "start", type: "start" },
            { nodeId: "http_1", type: "http-request", config: { url: `http://127.0.0.1:${port}/login` } },
            {
              nodeId: "assert1",
              type: "assertion",
              config: {
                assertions: [cookieAssertion("session", "abc"), cookieAssertion("theme", "dark"), cookieAssertion("csrf", "xyz")],
              },
            },
          ],
          edges: [
            { edgeId: "e1", source: "start", target: "http_1" },
            { edgeId: "e2", source: "http_1", target: "assert1" },
          ],
        }
        const output = await new WorkflowExecutor(makeDeps()).executeWorkflow(workflow)
        expect(output.nodeStatuses["assert1"]).toBe("passed")
        const headers = (output.results.find((r) => r.nodeId === "http_1")?.response as { headers: Record<string, string> }).headers
        expect(headers["set-cookie"]?.split("\n")).toHaveLength(3)
      } finally {
        server.close()
      }
    })

    it("resolves each branched assertion from its own HTTP predecessor", async () => {
      const { createServer } = await import("node:http")
      const server = createServer((request, response) => {
        const finish = () => {
          response.statusCode = request.url === "/first" ? 201 : 202
          response.end("{}")
        }
        if (request.url === "/second") setTimeout(finish, 10)
        else finish()
      })
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = (server.address() as { port: number }).port
      try {
        const workflow: WorkflowGraph = {
          nodes: [
            { nodeId: "start", type: "start" },
            { nodeId: "http_first", type: "http-request", config: { url: `http://127.0.0.1:${port}/first` } },
            { nodeId: "delay_first", type: "delay", config: { duration: 60 } },
            { nodeId: "http_second", type: "http-request", config: { url: `http://127.0.0.1:${port}/second` } },
            {
              nodeId: "assert_first",
              type: "assertion",
              config: { assertions: [{ source: "status", path: "", operator: "equals", expectedValue: 201 }] },
            },
            {
              nodeId: "assert_second",
              type: "assertion",
              config: { assertions: [{ source: "status", path: "", operator: "equals", expectedValue: 202 }] },
            },
          ],
          edges: [
            { edgeId: "start-first", source: "start", target: "http_first" },
            { edgeId: "first-delay", source: "http_first", target: "delay_first" },
            { edgeId: "delay-assert", source: "delay_first", target: "assert_first" },
            { edgeId: "start-second", source: "start", target: "http_second" },
            { edgeId: "second-assert", source: "http_second", target: "assert_second" },
          ],
        }

        const output = await new WorkflowExecutor(makeDeps()).executeWorkflow(workflow)

        expect(output.nodeStatuses["assert_first"]).toBe("passed")
        expect(output.nodeStatuses["assert_second"]).toBe("passed")
        expect(output.results.find((result) => result.nodeId === "assert_first")?.assertions?.[0]?.sourceNodeId).toBe("http_first")
        expect(output.results.find((result) => result.nodeId === "assert_second")?.assertions?.[0]?.sourceNodeId).toBe("http_second")
      } finally {
        server.close()
      }
    })

    it("records ambiguous HTTP predecessors instead of choosing one", async () => {
      const workflow: WorkflowGraph = {
        nodes: [
          { nodeId: "start", type: "start" },
          { nodeId: "http_a", type: "http-request" },
          { nodeId: "http_b", type: "http-request" },
          {
            nodeId: "assert1",
            type: "assertion",
            config: { assertions: [{ source: "status", path: "", operator: "equals", expectedValue: 200 }] },
          },
        ],
        edges: [
          { edgeId: "start-assert", source: "start", target: "assert1" },
          { edgeId: "a-assert", source: "http_a", target: "assert1" },
          { edgeId: "b-assert", source: "http_b", target: "assert1" },
        ],
      }
      const executor = new WorkflowExecutor(makeDeps())
      const results = (executor as unknown as { results: Map<string, unknown> }).results
      results.set("http_a", { type: "http-request", statusCode: 200 })
      results.set("http_b", { type: "http-request", statusCode: 200 })

      const output = await executor.executeWorkflow(workflow)
      const evaluation = output.results.find((result) => result.nodeId === "assert1")?.assertions?.[0]

      expect(output.status).toBe("failed")
      expect(evaluation).toMatchObject({
        actualState: "ambiguous-source",
        outcome: "fail",
        reasonCode: "ambiguous-source",
      })
    })

    it("persists every rule while honoring failureMode and expected templates", async () => {
      const workflow: WorkflowGraph = {
        variables: { expectedValue: 42 },
        nodes: [
          { nodeId: "start", type: "start" },
          { nodeId: "http_1", type: "http-request" },
          {
            nodeId: "assert1",
            type: "assertion",
            config: {
              failureMode: "first",
              assertions: [
                { source: "prev", path: "response.body.token", operator: "equals", expectedValue: "wrong" },
                { source: "prev", path: "response.body.value", operator: "equals", expectedValue: "{{variables.expectedValue}}" },
              ],
            },
          },
        ],
        edges: [
          { edgeId: "start-assert", source: "start", target: "assert1" },
          { edgeId: "http-assert", source: "http_1", target: "assert1" },
        ],
      }
      const executor = new WorkflowExecutor(makeDeps())
      ;(executor as unknown as { results: Map<string, unknown> }).results.set("http_1", {
        type: "http-request",
        body: { token: "raw-secret-token", value: 42 },
      })

      const output = await executor.executeWorkflow(workflow)
      const result = output.results.find((item) => item.nodeId === "assert1")

      expect(result?.assertions).toHaveLength(2)
      expect(result?.assertions?.[0]).toMatchObject({ outcome: "fail", reasonCode: "comparison-failed" })
      expect(result?.assertions?.[1]).toMatchObject({ outcome: "skipped", reasonCode: "skipped-after-failure" })
      expect(output.failedNodes).toContain("assert1")
      expect(JSON.stringify(result?.assertions)).not.toContain("raw-secret-token")
      expect(result?.assertions?.[1]?.expectedState).toBe("resolved-template")
    })

    it("resolves an expected-value template before comparison", async () => {
      const workflow: WorkflowGraph = {
        variables: { actual: 42, expected: 42, secretActual: "resolved-secret-value" },
        nodes: [
          { nodeId: "start", type: "start" },
          {
            nodeId: "assert1",
            type: "assertion",
            config: {
              assertions: [
                { source: "variables", path: "actual", operator: "equals", expectedValue: "{{variables.expected}}" },
                { source: "variables", path: "secretActual", operator: "equals", expectedValue: "{{secrets.API_KEY}}" },
              ],
            },
          },
        ],
        edges: [{ edgeId: "start-assert", source: "start", target: "assert1" }],
      }

      const output = await new WorkflowExecutor(
        makeDeps({ secrets: { API_KEY: "resolved-secret-value" } }),
      ).executeWorkflow(workflow)

      expect(output.status).toBe("passed")
      const evaluations = output.results.find((result) => result.nodeId === "assert1")?.assertions
      expect(evaluations?.[0]).toMatchObject({
        expectedState: "resolved-template",
        outcome: "pass",
        reasonCode: "passed",
      })
      expect(evaluations?.[1]).toMatchObject({ expectedState: "resolved-template", outcome: "pass" })
      expect(JSON.stringify(evaluations)).not.toContain("resolved-secret-value")
    })

    it("preserves a canonical null expected value in structured evidence", async () => {
      const workflow: WorkflowGraph = {
        variables: { actualNull: null },
        nodes: [
          { nodeId: "start", type: "start" },
          {
            nodeId: "assert1",
            type: "assertion",
            config: {
              failureMode: "all",
              assertions: [
                { source: "variables", path: "actualNull", operator: "equals", expectedValue: null },
                { source: "variables", path: "missing", operator: "equals", expectedValue: null },
              ],
            },
          },
        ],
        edges: [{ edgeId: "start-assert", source: "start", target: "assert1" }],
      }

      const output = await new WorkflowExecutor(makeDeps()).executeWorkflow(workflow)
      const evaluations = output.results.find((result) => result.nodeId === "assert1")?.assertions

      expect(evaluations?.[0]).toMatchObject({ expectedType: "null", actualType: "null", outcome: "pass" })
      expect(evaluations?.[1]).toMatchObject({ expectedType: "null", actualState: "missing", outcome: "fail" })
    })

    it("honors assertion continueOnFail and response.duration in milliseconds", async () => {
      const workflow: WorkflowGraph = {
        nodes: [
          { nodeId: "start", type: "start" },
          { nodeId: "http_1", type: "http-request" },
          {
            nodeId: "assert1",
            type: "assertion",
            config: {
              continueOnFail: true,
              failureMode: "all",
              assertions: [
                { source: "prev", path: "response.duration", operator: "lt", expectedValue: 100 },
                { source: "prev", path: "response.duration", operator: "lt", expectedValue: 1000 },
              ],
            },
          },
          { nodeId: "delay", type: "delay", config: { duration: 0 } },
        ],
        edges: [
          { edgeId: "start-assert", source: "start", target: "assert1" },
          { edgeId: "http-assert", source: "http_1", target: "assert1" },
          { edgeId: "assert-delay", source: "assert1", target: "delay" },
        ],
      }
      const executor = new WorkflowExecutor({ ...makeDeps(), baseUrl: "http://harness" })
      ;(executor as unknown as { results: Map<string, unknown> }).results.set("http_1", {
        type: "http-request",
        duration: 250,
      })

      const output = await executor.executeWorkflow(workflow)

      expect(output.status).toBe("failed")
      expect(output.nodeStatuses["delay"]).toBe("passed")
      expect(output.results.find((result) => result.nodeId === "assert1")?.assertions).toEqual([
        expect.objectContaining({ outcome: "fail", actualType: "number" }),
        expect.objectContaining({ outcome: "pass", actualType: "number" }),
      ])
    })
  })

  describe("delay nodes", () => {
    it("collapses delay to 0 in harness mode", async () => {
      const workflow: WorkflowGraph = {
        nodes: [
          { nodeId: "start", type: "start" },
          { nodeId: "delay1", type: "delay", config: { duration: 5000 } },
          { nodeId: "end", type: "end" },
        ],
        edges: [
          { edgeId: "e1", source: "start", target: "delay1" },
          { edgeId: "e2", source: "delay1", target: "end" },
        ],
      }
      const executor = new WorkflowExecutor(makeDeps({ baseUrl: "http://localhost:9999" }))
      const start = Date.now()
      const output = await executor.executeWorkflow(workflow)
      const elapsed = Date.now() - start
      expect(elapsed).toBeLessThan(1000) // Should be instant in harness mode
      expect(output.nodeStatuses["delay1"]).toBe("passed")
    })

    it("uses the jitter bounds instead of the fixed duration when jitter is configured", async () => {
      const workflow: WorkflowGraph = {
        nodes: [
          { nodeId: "start", type: "start" },
          { nodeId: "delay1", type: "delay", config: { duration: 5000, jitter: { minMs: 2000, maxMs: 2000 } } },
          { nodeId: "end", type: "end" },
        ],
        edges: [
          { edgeId: "e1", source: "start", target: "delay1" },
          { edgeId: "e2", source: "delay1", target: "end" },
        ],
      }
      const executor = new WorkflowExecutor(makeDeps())
      const output = await executor.executeWorkflow(workflow)
      expect(output.nodeStatuses["delay1"]).toBe("passed")
      expect(output.results.find((r) => r.nodeId === "delay1")?.duration).toBe(2000)
    })
  })

  describe("cancellation", () => {
    it("stops execution when cancelled before start", async () => {
      const workflow: WorkflowGraph = {
        nodes: [
          { nodeId: "start", type: "start" },
          { nodeId: "end", type: "end" },
        ],
        edges: [{ edgeId: "e1", source: "start", target: "end" }],
      }
      const controller = new AbortController()
      controller.abort()
      const executor = new WorkflowExecutor(makeDeps())
      const output = await executor.executeWorkflow(workflow, { cancelSignal: controller.signal })
      expect(output.status).toBe("cancelled")
    })

    it("reports a cancel during a delay as a cancelled run, the delay as cut short and nothing after it", async () => {
      const workflow: WorkflowGraph = {
        nodes: [
          { nodeId: "start", type: "start" },
          { nodeId: "delay1", type: "delay", config: { duration: 5000 } },
          { nodeId: "end", type: "end" },
        ],
        edges: [
          { edgeId: "e1", source: "start", target: "delay1" },
          { edgeId: "e2", source: "delay1", target: "end" },
        ],
      }
      const controller = new AbortController()
      setTimeout(() => controller.abort(), 50)
      const started = Date.now()
      const output = await new WorkflowExecutor(makeDeps()).executeWorkflow(workflow, { cancelSignal: controller.signal })
      expect(Date.now() - started).toBeLessThan(1000)
      expect(output.status).toBe("cancelled")
      expect(output.nodeStatuses["delay1"]).toBe("skipped")
      expect(output.nodeStatuses["end"]).toBeUndefined()
      expect(output.failedNodes).toEqual([])
      expect(output.results.find((r) => r.nodeId === "delay1")).toMatchObject({ status: "skipped" })
    })

    it("stops a merge waiting on a predecessor that will never land", async () => {
      // `orphan` is never reached, so the merge would wait out its full 30 s window.
      const workflow: WorkflowGraph = {
        nodes: [
          { nodeId: "start", type: "start" },
          { nodeId: "orphan", type: "delay", config: { duration: 1 } },
          { nodeId: "merge1", type: "merge", config: { mergeStrategy: "all" } },
        ],
        edges: [
          { edgeId: "e1", source: "start", target: "merge1" },
          { edgeId: "e2", source: "orphan", target: "merge1" },
        ],
      }
      const controller = new AbortController()
      setTimeout(() => controller.abort(), 50)
      const started = Date.now()
      const output = await new WorkflowExecutor(makeDeps()).executeWorkflow(workflow, { cancelSignal: controller.signal })
      expect(Date.now() - started).toBeLessThan(1000)
      expect(output.status).toBe("cancelled")
      expect(output.nodeStatuses["merge1"]).toBe("skipped")
    })
  })

  describe("http-request timeout", () => {
    // Answers after `delayMs`, or rejects with the signal's reason the way undici does.
    function slowHttp(delayMs: number, defaultTimeoutMs: number): SafeHttp {
      const fetchImpl = (_url: string, init: { signal?: AbortSignal | null }): Promise<Response> =>
        new Promise((resolve, reject) => {
          const timer = setTimeout(() => resolve(new Response("{}", { status: 200 })), delayMs)
          init.signal?.addEventListener("abort", () => {
            clearTimeout(timer)
            reject(init.signal?.reason)
          })
        })
      return new SafeHttp({ fetchImpl: fetchImpl as never, timeoutMs: defaultTimeoutMs })
    }

    const workflow = (timeout: number): WorkflowGraph => ({
      nodes: [
        { nodeId: "start", type: "start" },
        { nodeId: "http_1", type: "http-request", config: { method: "GET", url: "http://localhost/slow", timeout } },
      ],
      edges: [{ edgeId: "e1", source: "start", target: "http_1" }],
    })

    it("uses the node's timeout, not SafeHttp's default, as the deadline", async () => {
      // SafeHttp's default (standing in for its 30 s) is shorter than the
      // response; the node allows 5 s, so the request must succeed.
      const executor = new WorkflowExecutor({ ...makeDeps(), http: slowHttp(150, 50) })
      const output = await executor.executeWorkflow(workflow(5))
      expect(output.status).toBe("passed")
    })

    it("says how long it waited when the node's timeout fires", async () => {
      const executor = new WorkflowExecutor({ ...makeDeps(), http: slowHttp(1000, 30_000) })
      const output = await executor.executeWorkflow(workflow(0.05))
      expect(output.status).toBe("failed")
      expect(output.results.find((r) => r.nodeId === "http_1")?.error).toBe("Request timed out after 0.05s")
    })

    it("reports a cancel during the request as cancelled, not as a timeout", async () => {
      const executor = new WorkflowExecutor({ ...makeDeps(), http: slowHttp(1000, 30_000) })
      const controller = new AbortController()
      setTimeout(() => controller.abort(), 50)
      const output = await executor.executeWorkflow(workflow(5), { cancelSignal: controller.signal })
      expect(output.status).toBe("cancelled")
      expect(output.results.find((r) => r.nodeId === "http_1")).toMatchObject({
        status: "skipped",
        error: "Request cancelled",
      })
    })
  })

  describe("extraction", () => {
    it("extracts variables from HTTP response via dotted path", async () => {
      const executor = new WorkflowExecutor(makeDeps())
      // Simulate extraction by calling the private method
      const extractors = { userId: "body.id", token: "body.token" }
      const response = { status: "success", body: { id: 42, token: "abc" } }
      const outcomes = (executor as unknown as {
        extractVariables: (nodeId: string, e: Record<string, string>, r: unknown) => unknown
      }).extractVariables(
        "http_1",
        extractors,
        response,
      )
      const vars = (executor as unknown as { workflowVariables: Record<string, unknown> }).workflowVariables
      expect(vars["userId"]).toBe(42)
      expect(vars["token"]).toBe("abc")
      expect(outcomes).toEqual([
        { producerNodeId: "http_1", variableName: "userId", path: "body.id", matched: true, observedType: "number", failureReason: null },
        { producerNodeId: "http_1", variableName: "token", path: "body.token", matched: true, observedType: "string", failureReason: null },
      ])
    })

    it("records missing and null extractor outcomes without values", () => {
      const executor = new WorkflowExecutor(makeDeps())
      const outcomes = (executor as unknown as {
        extractVariables: (nodeId: string, e: Record<string, string>, r: unknown) => unknown
      }).extractVariables(
        "http_1",
        { missing: "body.missing", nullable: "body.nullable", wrongType: "body.items[0].id" },
        { status: "success", body: { nullable: null, items: {} } },
      )

      expect(outcomes).toEqual([
        { producerNodeId: "http_1", variableName: "missing", path: "body.missing", matched: false, observedType: null, failureReason: "path-missing", keptEarlierValue: false },
        { producerNodeId: "http_1", variableName: "nullable", path: "body.nullable", matched: true, observedType: "null", failureReason: null },
        { producerNodeId: "http_1", variableName: "wrongType", path: "body.items[0].id", matched: false, observedType: null, failureReason: "type-mismatch", keptEarlierValue: false },
      ])
      expect(JSON.stringify(outcomes)).not.toContain("value")
    })
  })

  describe("comparison operators", () => {
    const executor = new WorkflowExecutor(makeDeps())
    const compare = (executor as unknown as { compareValues: (a: unknown, op: string, e: unknown) => boolean })
      .compareValues

    it("equals with numeric comparison", () => {
      expect(compare(42, "equals", 42)).toBe(true)
      expect(compare(42, "equals", "42")).toBe(true)
      expect(compare(42, "equals", 99)).toBe(false)
    })

    it("distinguishes an expected JSON null from a missing value", () => {
      expect(compare(null, "equals", null)).toBe(true)
      expect(compare(undefined, "equals", null)).toBe(false)
      expect(compare(undefined, "notEquals", null)).toBe(true)
    })

    it("contains", () => {
      expect(compare("hello world", "contains", "world")).toBe(true)
      expect(compare("hello", "contains", "xyz")).toBe(false)
    })

    it("gt/lt/gte/lte", () => {
      expect(compare(10, "gt", 5)).toBe(true)
      expect(compare(5, "gt", 10)).toBe(false)
      expect(compare(10, "gte", 10)).toBe(true)
      expect(compare(5, "lt", 10)).toBe(true)
      expect(compare(10, "lte", 10)).toBe(true)
    })

    it("exists/notExists", () => {
      expect(compare("value", "exists", null)).toBe(true)
      expect(compare(null, "exists", null)).toBe(false)
      expect(compare(null, "notExists", null)).toBe(true)
      expect(compare("value", "notExists", null)).toBe(false)
    })

    it("count operator", () => {
      expect(compare([1, 2, 3], "count", 3)).toBe(true)
      expect(compare("abc", "count", 3)).toBe(true)
      expect(compare({ a: 1, b: 2 }, "count", 2)).toBe(true)
    })
  })

  describe("conditional merge gate", () => {
    type MergeCond = { branchIndex: number; field: string; operator: string; value: string }
    const gate = (
      conditions: MergeCond[],
      conditionLogic: "AND" | "OR",
      branches: unknown[],
    ) => {
      const executor = new WorkflowExecutor(makeDeps())
      const results = (executor as unknown as { results: Map<string, unknown> }).results
      const predIds = branches.map((b, i) => {
        const id = `b${i}`
        results.set(id, { type: "http-request", ...(b as object) })
        return id
      })
      return () =>
        (
          executor as unknown as {
            evaluateMergeConditions: (
              c: Record<string, unknown>,
              p: readonly string[],
              e: readonly unknown[],
            ) => void
          }
        ).evaluateMergeConditions({ conditions, conditionLogic }, predIds, [])
    }

    it("passes when a branch field matches (OR)", () => {
      expect(
        gate(
          [{ branchIndex: 0, field: "response.statusCode", operator: "equals", value: "201" }],
          "OR",
          [{ statusCode: 201 }],
        ),
      ).not.toThrow()
    })

    it("throws when the configured condition is not met", () => {
      expect(
        gate(
          [{ branchIndex: 0, field: "response.statusCode", operator: "equals", value: "201" }],
          "OR",
          [{ statusCode: 200 }],
        ),
      ).toThrow(/Conditional merge gate not satisfied/)
    })

    it("AND requires every condition to pass", () => {
      const conds: MergeCond[] = [
        { branchIndex: 0, field: "response.statusCode", operator: "equals", value: "200" },
        { branchIndex: 1, field: "response.body.ok", operator: "equals", value: "true" },
      ]
      expect(gate(conds, "AND", [{ statusCode: 200 }, { body: { ok: true } }])).not.toThrow()
      expect(gate(conds, "AND", [{ statusCode: 200 }, { body: { ok: false } }])).toThrow()
    })

    it("reads a field only the response object holds, such as a gRPC or SOAP status", () => {
      expect(
        gate(
          [{ branchIndex: 0, field: "response.status", operator: "equals", value: "OK" }],
          "OR",
          [{ status: "success", response: { status: "OK" } }],
        ),
      ).not.toThrow()
    })

    it("falls back to a top-level field the response object does not hold", () => {
      expect(
        gate(
          [{ branchIndex: 0, field: "response.duration", operator: "equals", value: "120" }],
          "OR",
          [{ duration: 120, response: { statusCode: 200 } }],
        ),
      ).not.toThrow()
    })

    it("no conditions means no gating", () => {
      expect(gate([], "AND", [{ statusCode: 500 }])).not.toThrow()
    })
  })

  describe("merge strategy first", () => {
    it("continues on the first branch to finish, without waiting for the others", async () => {
      // Two branches leave Start together. `fast` answers in 10 ms, `slow` in
      // 300 ms; the merge is `first`, so it takes whichever branch reaches it
      // first instead of waiting for both.
      const calls: Array<{ url: string; at: number }> = []
      const fetchImpl = (url: string): Promise<Response> => {
        calls.push({ url, at: Date.now() })
        const delay = url.endsWith("/slow") ? 300 : 10
        return new Promise((resolve) => setTimeout(() => resolve(new Response("{}", { status: 200 })), delay))
      }
      const http = new SafeHttp({ fetchImpl: fetchImpl as never })
      const workflow: WorkflowGraph = {
        nodes: [
          { nodeId: "start", type: "start" },
          { nodeId: "fast", type: "http-request", config: { method: "GET", url: "http://localhost/fast" } },
          { nodeId: "slow", type: "http-request", config: { method: "GET", url: "http://localhost/slow" } },
          { nodeId: "join", type: "merge", config: { mergeStrategy: "first" } },
          { nodeId: "after", type: "http-request", config: { method: "GET", url: "http://localhost/after" } },
        ],
        edges: [
          { edgeId: "e1", source: "start", target: "fast" },
          { edgeId: "e2", source: "start", target: "slow" },
          { edgeId: "e3", source: "fast", target: "join" },
          { edgeId: "e4", source: "slow", target: "join" },
          { edgeId: "e5", source: "join", target: "after" },
        ],
      }

      const started = Date.now()
      const events: ExecutorProgressEvent[] = []
      const output = await new WorkflowExecutor({
        ...makeDeps(),
        http,
        emitProgress: (event) => events.push(event),
      }).executeWorkflow(workflow)

      expect(output.status).toBe("passed")
      // Only the branch that had settled by then was merged; `slow` had not.
      expect(output.outputs["join"]).toEqual({ branches: ["fast"], status: "joined" })
      // The late branch joins the finished merge instead of re-running it, and
      // leaves the node as it was: not running.
      expect(output.nodeStatuses["join"]).toBe("passed")
      // One result for the merge, from the branch that completed it — the late
      // arrival restores the status only, so nothing records the node twice.
      expect(
        events.filter((event) => event.kind === "node.result" && event.nodeId === "join"),
      ).toHaveLength(1)
      // Downstream ran while the slow branch was still waiting: this merge
      // continues on the first branch to finish, not on the first to succeed.
      const after = calls.find((call) => call.url.endsWith("/after"))
      expect(after).toBeDefined()
      expect(after!.at - started).toBeLessThan(300)
      expect(calls.some((call) => call.url.endsWith("/slow"))).toBe(true)
    })

    it("continues on a failed branch the run was told to continue past", async () => {
      // `fast` fails, but its node has continueOnFail, so it still reaches the
      // merge — and being first, it is the branch the merge continues on. The
      // slow branch passes, but the merge is not waiting for a success.
      const done: string[] = []
      const fetchImpl = (url: string): Promise<Response> => {
        const failed = url.endsWith("/fast")
        const delay = url.endsWith("/slow") ? 200 : 10
        return new Promise((resolve) =>
          setTimeout(() => {
            done.push(url)
            resolve(new Response("{}", { status: failed ? 500 : 200 }))
          }, delay),
        )
      }
      const http = new SafeHttp({ fetchImpl: fetchImpl as never })
      const workflow: WorkflowGraph = {
        nodes: [
          { nodeId: "start", type: "start" },
          { nodeId: "fast", type: "http-request", config: { method: "GET", url: "http://localhost/fast", continueOnFail: true } },
          { nodeId: "slow", type: "http-request", config: { method: "GET", url: "http://localhost/slow" } },
          { nodeId: "join", type: "merge", config: { mergeStrategy: "first" } },
          { nodeId: "after", type: "http-request", config: { method: "GET", url: "http://localhost/after" } },
        ],
        edges: [
          { edgeId: "e1", source: "start", target: "fast" },
          { edgeId: "e2", source: "start", target: "slow" },
          { edgeId: "e3", source: "fast", target: "join" },
          { edgeId: "e4", source: "slow", target: "join" },
          { edgeId: "e5", source: "join", target: "after" },
        ],
      }

      const output = await new WorkflowExecutor({ ...makeDeps(), http }).executeWorkflow(workflow)

      expect(output.nodeStatuses["fast"]).toBe("failed")
      expect(output.nodeStatuses["join"]).toBe("passed")
      expect(output.nodeStatuses["after"]).toBe("passed")
      expect(done).toContain("http://localhost/after")
      // The run itself still reports the branch's failure.
      expect(output.status).toBe("failed")
      expect(output.failedNodes).toEqual(["fast"])
    })
  })

  describe("event emission", () => {
    it("emits node.status events", async () => {
      const events: Array<{ nodeId: string; status: string }> = []
      const workflow: WorkflowGraph = {
        nodes: [
          { nodeId: "start", type: "start" },
          { nodeId: "end", type: "end" },
        ],
        edges: [{ edgeId: "e1", source: "start", target: "end" }],
      }
      const deps = {
        ...makeDeps(),
        emitProgress: (event: { nodeId: string; status: string }) => {
          events.push({ nodeId: event.nodeId, status: event.status })
        },
      }
      const executor = new WorkflowExecutor(deps)
      await executor.executeWorkflow(workflow)
      expect(events.length).toBeGreaterThan(0)
      expect(events.some((e) => e.nodeId === "start")).toBe(true)
      expect(events.some((e) => e.nodeId === "end")).toBe(true)
    })

    it("emits the node error message when execution fails", async () => {
      const events: Array<{ nodeId: string; status: string; error?: string }> = []
      const workflow: WorkflowGraph = {
        nodes: [
          { nodeId: "start", type: "start" },
          { nodeId: "http_1", type: "http-request", config: {} },
        ],
        edges: [{ edgeId: "e1", source: "start", target: "http_1" }],
      }
      const executor = new WorkflowExecutor({
        ...makeDeps(),
        emitProgress: (event) => {
          if (event.kind === "node.status") {
            events.push({ nodeId: event.nodeId, status: event.status, error: event.error })
          }
        },
      })

      const output = await executor.executeWorkflow(workflow)

      expect(output.status).toBe("failed")
      expect(output.failedNodes).toContain("http_1")
      expect(output.failureMessage).toBe("Node http_1 failed")
      expect(events).toContainEqual({
        nodeId: "http_1",
        status: "failed",
        error: "Error: URL is required for HTTP request",
      })
    })
  })

  /**
   * Traversal walks every edge, so before this a node that two paths converged
   * on was executed once per path. For an http-request node that is a request
   * genuinely sent twice, and on the canvas it reads as the node going
   * running → failed → running → failed (`video/apiweave 4.mp4`, t=13.7–14.4s).
   * `merge` was the only node type immune, because it carries its own guard.
   */
  describe("a node reached by more than one path", () => {
    /** start → a, start → b, a → join, b → join. No merge node. */
    const diamond: WorkflowGraph = {
      nodes: [
        { nodeId: "start", type: "start" },
        { nodeId: "a", type: "delay", config: { duration: 1 } },
        { nodeId: "b", type: "delay", config: { duration: 1 } },
        { nodeId: "join", type: "delay", config: { duration: 1 } },
        { nodeId: "tail", type: "delay", config: { duration: 1 } },
      ],
      edges: [
        { edgeId: "e1", source: "start", target: "a" },
        { edgeId: "e2", source: "start", target: "b" },
        { edgeId: "e3", source: "a", target: "join" },
        { edgeId: "e4", source: "b", target: "join" },
        { edgeId: "e5", source: "join", target: "tail" },
      ],
    }

    it("executes it once, not once per path", async () => {
      const started: string[] = []
      const executor = new WorkflowExecutor({
        ...makeDeps(),
        emitProgress: (event) => {
          if (event.kind === "node.status" && event.status === "running") {
            started.push(event.nodeId)
          }
        },
      })

      const output = await executor.executeWorkflow(diamond)

      expect(output.status).toBe("passed")
      expect(started.filter((id) => id === "join")).toEqual(["join"])
    })

    it("does not walk the downstream twice either", async () => {
      const started: string[] = []
      const executor = new WorkflowExecutor({
        ...makeDeps(),
        emitProgress: (event) => {
          if (event.kind === "node.status" && event.status === "running") {
            started.push(event.nodeId)
          }
        },
      })

      await executor.executeWorkflow(diamond)

      // The second arrival joins the first rather than continuing past it, so
      // everything after the join is walked once as well.
      expect(started.filter((id) => id === "tail")).toEqual(["tail"])
    })

    it("still reports the join's failure to both paths", async () => {
      const failing: WorkflowGraph = {
        ...diamond,
        nodes: diamond.nodes.map((node) =>
          node.nodeId === "join" ? { nodeId: "join", type: "http-request", config: {} } : node,
        ),
      }
      const statuses: string[] = []
      const executor = new WorkflowExecutor({
        ...makeDeps(),
        emitProgress: (event) => {
          if (event.kind === "node.status" && event.nodeId === "join") statuses.push(event.status)
        },
      })

      const output = await executor.executeWorkflow(failing)

      expect(output.status).toBe("failed")
      expect(output.failedNodes).toContain("join")
      // One running, one failed — the pair the video showed twice.
      expect(statuses).toEqual(["running", "failed"])
    })
  })

  describe("per-node execution window + secret refs (5.1/5.3)", () => {
    it("stamps startedAt/completedAt on a completed delay node", async () => {
      const workflow: WorkflowGraph = {
        nodes: [
          { nodeId: "start", type: "start" },
          { nodeId: "delay", type: "delay", config: { duration: 10 } },
          { nodeId: "end", type: "end" },
        ],
        edges: [
          { edgeId: "e1", source: "start", target: "delay" },
          { edgeId: "e2", source: "delay", target: "end" },
        ],
      }
      const executor = new WorkflowExecutor({ ...makeDeps(), baseUrl: "http://harness" })
      const output = await executor.executeWorkflow(workflow)
      const delayResult = output.results.find((r) => r.nodeId === "delay")
      expect(delayResult?.status).toBe("passed")
      expect(delayResult?.startedAt).toBe("2026-01-02T03:04:05.000Z")
      expect(delayResult?.completedAt).toBe("2026-01-02T03:04:05.000Z")
    })

    it("records secretRefs (names only) on a node that references {{secrets.X}}", async () => {
      const workflow: WorkflowGraph = {
        nodes: [
          { nodeId: "start", type: "start" },
          {
            nodeId: "http_1",
            type: "http-request",
            config: { method: "POST", url: "", body: "{{secrets.API_KEY}}" },
          },
          { nodeId: "end", type: "end" },
        ],
        edges: [
          { edgeId: "e1", source: "start", target: "http_1" },
          { edgeId: "e2", source: "http_1", target: "end" },
        ],
      }
      const executor = new WorkflowExecutor(makeDeps({ secrets: { API_KEY: "secret-value" } }))
      const output = await executor.executeWorkflow(workflow)
      expect(output.status).toBe("failed")
      const httpResult = output.results.find((r) => r.nodeId === "http_1")
      expect(httpResult?.secretRefs).toEqual(["API_KEY"])
      expect(httpResult?.startedAt).toBe("2026-01-02T03:04:05.000Z")
      expect(httpResult?.completedAt).toBe("2026-01-02T03:04:05.000Z")
    })
  })

  describe("delay cancellation", () => {
    it("stops a delay whose run was cancelled before the delay node started", async () => {
      const workflow: WorkflowGraph = {
        nodes: [
          { nodeId: "start", type: "start" },
          { nodeId: "wait", type: "delay", config: { duration: 5000 } },
          { nodeId: "end", type: "end" },
        ],
        edges: [
          { edgeId: "e1", source: "start", target: "wait" },
          { edgeId: "e2", source: "wait", target: "end" },
        ],
      }
      const controller = new AbortController()
      const started = Date.now()
      const pending = new WorkflowExecutor(makeDeps()).executeWorkflow(workflow, { cancelSignal: controller.signal })
      // Past the executor's up-front abort check, before the delay registers its listener.
      controller.abort()
      const output = await pending
      expect(Date.now() - started).toBeLessThan(1000)
      expect(output.results.find((result) => result.nodeId === "wait")?.status).not.toBe("passed")
    })
  })

  describe("cycle protection", () => {
    it("fails a cyclic graph before sending any request, naming the cycle", async () => {
      let requests = 0
      const http = new SafeHttp({
        fetchImpl: (async () => {
          requests += 1
          return new Response("{}", { status: 200 })
        }) as never,
      })
      const workflow: WorkflowGraph = {
        nodes: [
          { nodeId: "start", type: "start" },
          { nodeId: "http", type: "http-request", label: "Fetch", config: { method: "GET", url: "http://localhost/x" } },
          { nodeId: "delay", type: "delay", label: "Wait", config: { duration: 0 } },
        ],
        edges: [
          { edgeId: "e1", source: "start", target: "http" },
          { edgeId: "e2", source: "http", target: "delay" },
          { edgeId: "e3", source: "delay", target: "http" },
        ],
      }
      const output = await new WorkflowExecutor({ ...makeDeps(), http }).executeWorkflow(workflow)
      expect(output.status).toBe("failed")
      expect(output.failureMessage).toBe("Workflow contains a cycle: Fetch → Wait → Fetch")
      expect(output.failedNodes).toEqual(["http", "delay"])
      expect(output.results.map((stored) => ({
        nodeId: stored.nodeId,
        status: stored.status,
        duration: stored.duration,
        error: stored.error,
      }))).toEqual([
        { nodeId: "http", status: "failed", duration: 0, error: output.failureMessage },
        { nodeId: "delay", status: "failed", duration: 0, error: output.failureMessage },
      ])
      expect(requests).toBe(0)
    })
  })

  describe("call workflow nodes", () => {
    function callerWorkflow(config: Record<string, unknown>): WorkflowGraph {
      return {
        nodes: [
          { nodeId: "start", type: "start" },
          { nodeId: "call1", type: "workflow", config },
          { nodeId: "end", type: "end" },
        ],
        edges: [
          { edgeId: "e1", source: "start", target: "call1" },
          { edgeId: "e2", source: "call1", target: "end" },
        ],
      }
    }

    it("fails clearly when no target workflow is configured", async () => {
      const executor = new WorkflowExecutor(makeDeps())
      const output = await executor.executeWorkflow(callerWorkflow({}))
      expect(output.status).toBe("failed")
      expect(output.failedNodes).toContain("call1")
    })

    it("fails clearly when the runner has no resolveWorkflow dependency wired", async () => {
      const executor = new WorkflowExecutor(makeDeps())
      const output = await executor.executeWorkflow(callerWorkflow({ targetWorkflowId: "wf-1" }))
      expect(output.status).toBe("failed")
      expect(output.failedNodes).toContain("call1")
    })

    it("fails clearly when the target workflow cannot be resolved", async () => {
      const executor = new WorkflowExecutor({ ...makeDeps(), resolveWorkflow: () => undefined })
      const output = await executor.executeWorkflow(callerWorkflow({ targetWorkflowId: "missing" }))
      expect(output.status).toBe("failed")
      expect(output.failedNodes).toContain("call1")
    })

    it("maps caller variables in, runs the sub-workflow, and maps its outputs back out", async () => {
      const executor = new WorkflowExecutor({
        ...makeDeps(),
        resolveWorkflow: (workflowId) =>
          workflowId === "sub-1"
            ? {
                name: "Authenticate",
                nodes: [
                  { nodeId: "start", type: "start" },
                  { nodeId: "end", type: "end" },
                ],
                edges: [{ edgeId: "e1", source: "start", target: "end" }],
              }
            : undefined,
      })
      const workflow: WorkflowGraph = {
        ...callerWorkflow({
          targetWorkflowId: "sub-1",
          // Round-trips the caller's variable through the child and back so
          // both mapping directions are exercised in one assertion: the
          // input mapping resolves `{{variables.callerUser}}` in THIS
          // executor's scope and seeds the child's `username` variable; the
          // output mapping then reads that same value back off the child's
          // `extractedVariables` under a different caller-side name.
          inputMapping: { username: "{{variables.callerUser}}" },
          outputMapping: { echoedUser: "username" },
        }),
        variables: { callerUser: "kay" },
      }
      const output = await executor.executeWorkflow(workflow)
      expect(output.status).toBe("passed")
      expect(output.extractedVariables["echoedUser"]).toBe("kay")
      const result = output.results.find((r) => r.nodeId === "call1")
      expect(result?.status).toBe("passed")
      expect(result?.subWorkflow).toMatchObject({
        workflowId: "sub-1",
        status: "passed",
        nodeCount: 2,
        failedNodeCount: 0,
        outputVariableNames: ["echoedUser"],
      })
      // Raw per-node sub-workflow results must never be embedded on the
      // caller's node result — only the summary above (see the redaction-gap
      // rationale on `NodeResult.subWorkflow`).
      expect(result).not.toHaveProperty("subWorkflow.results")
    })

    describe("inputMapping", () => {
      const echoChild = {
        name: "Echo",
        nodes: [
          { nodeId: "start", type: "start" },
          { nodeId: "end", type: "end" },
        ],
        edges: [{ edgeId: "e1", source: "start", target: "end" }],
      }

      async function callWith(
        inputMapping: Record<string, string>,
        variables: Record<string, unknown>,
        outputMapping: Record<string, string>,
        secrets: Record<string, string> = {},
      ) {
        let childRuns = 0
        const executor = new WorkflowExecutor({
          ...makeDeps(),
          secrets,
          resolveWorkflow: () => {
            childRuns += 1
            return echoChild
          },
        })
        const output = await executor.executeWorkflow({
          ...callerWorkflow({ targetWorkflowId: "sub-1", inputMapping, outputMapping }),
          variables,
        })
        return { output, childRuns, result: output.results.find((r) => r.nodeId === "call1") }
      }

      it("fails the call, naming the key, when a placeholder is not set in the caller", async () => {
        const { output, result } = await callWith({ title: "{{variables.missing}}" }, {}, { got: "title" })
        expect(output.status).toBe("failed")
        expect(result?.error).toBe("inputMapping.title: {{variables.missing}} is not set in the caller")
        expect(output.extractedVariables).not.toHaveProperty("got")
      })

      it("fails the call when one placeholder of a mixed template is not set", async () => {
        const { output, result } = await callWith({ label: "case {{variables.n}} of {{env.TOTAL}}" }, { n: 2 }, {})
        expect(output.status).toBe("failed")
        expect(result?.error).toBe("inputMapping.label: {{env.TOTAL}} is not set in the caller")
      })

      it("still refuses a secret in the mapping", async () => {
        const { output, result } = await callWith({ token: "{{secrets.API_KEY}}" }, {}, {}, { API_KEY: "k-value" })
        expect(output.status).toBe("failed")
        expect(result?.error).toContain("Secret substitution not allowed")
        expect(JSON.stringify(output)).not.toContain("k-value")
      })

      it("passes a single placeholder's raw value, keeping its type", async () => {
        const record = { title: "First case", tags: ["a", "b"], open: true }
        const { output } = await callWith(
          { record: "{{variables.record}}", count: "{{variables.count}}", flag: "{{variables.flag}}", list: " {{variables.list}} " },
          { record, count: 3, flag: false, list: [1, 2] },
          { record: "record", count: "count", flag: "flag", list: "list" },
        )
        expect(output.status).toBe("passed")
        expect(output.extractedVariables).toMatchObject({ record, count: 3, flag: false, list: [1, 2] })
      })

      it("passes an array element by index, and fails the call on an index past the end", async () => {
        const cars = [{ brand: "Northwind" }, { brand: "Southwind" }]
        const { output } = await callWith(
          { car: "{{variables.cars[1]}}", brand: "{{variables.cars[0].brand}}" },
          { cars },
          { car: "car", brand: "brand" },
        )
        expect(output.status).toBe("passed")
        expect(output.extractedVariables).toMatchObject({ car: { brand: "Southwind" }, brand: "Northwind" })

        const { output: past, result } = await callWith({ car: "{{variables.cars[2]}}" }, { cars }, {})
        expect(past.status).toBe("failed")
        expect(result?.error).toBe("inputMapping.car: {{variables.cars[2]}} is not set in the caller")
      })

      it("passes a {{prev.…}} placeholder's raw value, keeping its type", async () => {
        const { createServer } = await import("node:http")
        const server = createServer((_request, response) => {
          response.writeHead(200, { "content-type": "application/json" })
          response.end(JSON.stringify({ items: [{ id: 1 }, { id: 2 }] }))
        })
        await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
        const port = (server.address() as { port: number }).port
        try {
          const executor = new WorkflowExecutor({ ...makeDeps(), resolveWorkflow: () => echoChild })
          const output = await executor.executeWorkflow({
            nodes: [
              { nodeId: "start", type: "start" },
              { nodeId: "fetch", type: "http-request", config: { method: "GET", url: `http://127.0.0.1:${port}/items` } },
              {
                nodeId: "call1",
                type: "workflow",
                config: {
                  targetWorkflowId: "sub-1",
                  inputMapping: { items: "{{prev.response.body.items}}" },
                  outputMapping: { echoed: "items" },
                },
              },
              { nodeId: "end", type: "end" },
            ],
            edges: [
              { edgeId: "e1", source: "start", target: "fetch" },
              { edgeId: "e2", source: "fetch", target: "call1" },
              { edgeId: "e3", source: "call1", target: "end" },
            ],
          })
          expect(output.status).toBe("passed")
          expect(output.extractedVariables["echoed"]).toEqual([{ id: 1 }, { id: 2 }])
        } finally {
          server.close()
        }
      })

      it("keeps a mixed template as text", async () => {
        const { output } = await callWith(
          { label: "case {{variables.n}}: {{variables.record}}" },
          { n: 2, record: { id: 7 } },
          { label: "label" },
        )
        expect(output.extractedVariables["label"]).toBe('case 2: {"id":7}')
      })
    })

    it("propagates a sub-workflow's own extracted variable through outputMapping", async () => {
      const executor = new WorkflowExecutor({
        ...makeDeps(),
        resolveWorkflow: () => ({
          name: "Sub",
          nodes: [
            { nodeId: "start", type: "start" },
            { nodeId: "end", type: "end" },
          ],
          edges: [{ edgeId: "e1", source: "start", target: "end" }],
          variables: { issuedToken: "sub-token-value" },
        }),
      })
      const output = await executor.executeWorkflow(
        callerWorkflow({
          targetWorkflowId: "sub-1",
          outputMapping: { callerToken: "issuedToken" },
        }),
      )
      expect(output.status).toBe("passed")
      expect(output.extractedVariables["callerToken"]).toBe("sub-token-value")
    })

    it("fails instead of hanging when a chain of Call Workflow nodes cycles back on itself", async () => {
      const executor = new WorkflowExecutor({
        ...makeDeps(),
        resolveWorkflow: () => ({
          name: "Self-caller",
          nodes: [
            { nodeId: "start", type: "start" },
            { nodeId: "call1", type: "workflow", config: { targetWorkflowId: "self" } },
            { nodeId: "end", type: "end" },
          ],
          edges: [
            { edgeId: "e1", source: "start", target: "call1" },
            { edgeId: "e2", source: "call1", target: "end" },
          ],
        }),
      })
      const output = await executor.executeWorkflow(callerWorkflow({ targetWorkflowId: "self" }))
      expect(output.status).toBe("failed")
      expect(output.failedNodes).toContain("call1")
    })

    it("refuses a child workflow with a needs-review step before any child node runs", async () => {
      const outputs: ExecutorOutput[] = []
      const executor = new WorkflowExecutor({
        ...makeDeps(),
        resolveWorkflow: (workflowId) =>
          workflowId === "review-flow"
            ? {
                name: "Review flow",
                nodes: [
                  { nodeId: "start", type: "start" },
                  { nodeId: "wait", type: "delay", label: "Wait", config: { duration: 0 } },
                  { nodeId: "gap", type: "browser", label: "Upload passport", config: { action: "needs-review", reason: "upload" } },
                  { nodeId: "end", type: "end" },
                ],
                edges: [
                  { edgeId: "e1", source: "start", target: "wait" },
                  { edgeId: "e2", source: "wait", target: "gap" },
                  { edgeId: "e3", source: "gap", target: "end" },
                ],
              }
            : undefined,
        subRun: {
          begin: () => ({ runId: "child-run", deps: makeDeps() }),
          finish: (_runId, output) => {
            if (output !== undefined) outputs.push(output)
          },
        },
      })

      const output = await executor.executeWorkflow(callerWorkflow({ targetWorkflowId: "review-flow" }))

      expect(output.status).toBe("failed")
      const call = output.results.find((result) => result.nodeId === "call1")
      expect(call?.error).toBe(
        'Sub-workflow Review flow failed at "Upload passport": Browser step: needs review: Upload passport (upload); repair or delete it',
      )
      const child = outputs[0]
      expect(child?.status).toBe("failed")
      expect(child?.results.map((result) => result.nodeId)).toEqual(["gap"])
      expect(child?.failedNodes).toEqual(["gap"])
      expect(child?.nodeStatuses["wait"]).toBeUndefined()
      expect(child?.nodeStatuses["gap"]).toBe("failed")
    })

    /**
     * The failure text the caller's node reports for the child workflow named
     * "Login" — read from the stored node result's `error`, which is where a
     * run record, a CLI reporter and an MCP evidence read all find it.
     */
    async function callFailure(child: Omit<ResolvedSubWorkflow, "name">): Promise<string> {
      const executor = new WorkflowExecutor({
        ...makeDeps(),
        resolveWorkflow: () => ({ name: "Login", ...child }),
      })
      const output = await executor.executeWorkflow(callerWorkflow({ targetWorkflowId: "sub-1" }))
      expect(output.status).toBe("failed")
      const result = output.results.find((r) => r.nodeId === "call1")
      expect(result?.status).toBe("failed")
      expect(typeof result?.error).toBe("string")
      return result?.error ?? ""
    }

    it("names the step that failed inside the called workflow, with its error", async () => {
      const message = await callFailure({
        nodes: [
          { nodeId: "start", type: "start" },
          { nodeId: "fill", type: "http-request", label: "Fill password", config: { url: "http://127.0.0.1:1/x" } },
          { nodeId: "end", type: "end" },
        ],
        edges: [
          { edgeId: "e1", source: "start", target: "fill" },
          { edgeId: "e2", source: "fill", target: "end" },
        ],
      })
      expect(message).toMatch(/^Sub-workflow Login failed at "Fill password": .+/)
      expect(message).not.toContain("node(s)")
    })

    it("falls back to the failed node's id, and counts the others", async () => {
      const message = await callFailure({
        nodes: [
          { nodeId: "start", type: "start" },
          { nodeId: "fill", type: "http-request", label: "Fill password", config: { url: "http://127.0.0.1:1/x", continueOnFail: true } },
          { nodeId: "submit", type: "http-request", config: { url: "http://127.0.0.1:1/x", continueOnFail: true } },
          { nodeId: "end", type: "end" },
        ],
        edges: [
          { edgeId: "e1", source: "start", target: "fill" },
          { edgeId: "e2", source: "fill", target: "submit" },
          { edgeId: "e3", source: "submit", target: "end" },
        ],
      })
      expect(message).toMatch(/^Sub-workflow Login failed at "Fill password": .+ \(\+1 more\)$/)
      expect(message).not.toContain('at "submit"')
    })

    it("reports the HTTP status a child step failed on instead of 'no error reported'", async () => {
      const { createServer } = await import("node:http")
      const server = createServer((_request, response) => {
        response.statusCode = 404
        response.end("{}")
      })
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = (server.address() as { port: number }).port
      try {
        const message = await callFailure({
          nodes: [
            { nodeId: "start", type: "start" },
            { nodeId: "login", type: "http-request", label: "POST /auth/login", config: { method: "POST", url: `http://127.0.0.1:${port}/auth/login` } },
            { nodeId: "end", type: "end" },
          ],
          edges: [
            { edgeId: "e1", source: "start", target: "login" },
            { edgeId: "e2", source: "login", target: "end" },
          ],
        })
        // A status-only failure has no `error` text on the child result, so it
        // read "no error reported" while the same step run directly said
        // `Status 404`.
        expect(message).toContain('failed at "POST /auth/login": Status 404')
        expect(message).not.toContain("no error reported")
      } finally {
        server.close()
      }
    })
  })

  describe("http-request response bodies", () => {
    async function fetchOnce(handler: (response: import("node:http").ServerResponse) => void, secrets?: Record<string, string>) {
      const { createServer } = await import("node:http")
      const server = createServer((_request, response) => handler(response))
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = (server.address() as { port: number }).port
      try {
        const output = await new WorkflowExecutor(makeDeps({ secrets })).executeWorkflow({
          nodes: [
            { nodeId: "start", type: "start" },
            { nodeId: "http_1", type: "http-request", config: { url: `http://127.0.0.1:${port}/x` } },
          ],
          edges: [{ edgeId: "e1", source: "start", target: "http_1" }],
        })
        return output.results.find((r) => r.nodeId === "http_1")?.response as Record<string, unknown>
      } finally {
        server.closeAllConnections()
        server.close()
      }
    }

    it("marks a body over 1 MiB as truncated, keeps its first 1 MiB and records the full size", async () => {
      const size = 1024 * 1024 + 10
      const response = await fetchOnce((res) => {
        res.setHeader("Content-Type", "text/plain")
        res.end("a".repeat(size))
      })
      expect(response["truncated"]).toBe(true)
      expect(response["responseSizeBytes"]).toBe(size)
      expect((response["body"] as string).length).toBe(1024 * 1024)
    })

    it("does not report a compressed Content-Length as the size of a truncated body", async () => {
      const { gzipSync } = await import("node:zlib")
      const response = await fetchOnce((res) => {
        res.setHeader("Content-Type", "text/plain")
        res.setHeader("Content-Encoding", "gzip")
        res.end(gzipSync("a".repeat(2 * 1024 * 1024)))
      })
      expect(response["truncated"]).toBe(true)
      expect((response["body"] as string).length).toBe(1024 * 1024)
      expect(response["responseSizeBytes"]).toBeUndefined()
    })

    it("stores a binary body as base64 instead of mangled UTF-8", async () => {
      const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0x00])
      const response = await fetchOnce((res) => {
        res.setHeader("Content-Type", "image/png")
        res.end(png)
      })
      expect(response["bodyEncoding"]).toBe("base64")
      expect(response["body"]).toBe(png.toString("base64"))
      expect(response["responseSizeBytes"]).toBe(png.byteLength)
    })

    it("cuts a truncated binary body to whole base64 triples before encoding it", async () => {
      const limit = 1024 * 1024
      const response = await fetchOnce((res) => {
        res.setHeader("Content-Type", "application/octet-stream")
        res.end(Buffer.alloc(limit + 5, 0xff))
      })
      expect(response["truncated"]).toBe(true)
      expect(response["bodyEncoding"]).toBe("base64")
      const stored = Buffer.from(response["body"] as string, "base64")
      expect(stored.length).toBe(limit - (limit % 3))
      expect(stored.length % 3).toBe(0)
    })

    it("does not leave the start of a secret at the cut of a truncated binary body", async () => {
      const limit = 1024 * 1024
      const secret = "FAKE-secret-0123456789"
      const body = Buffer.concat([Buffer.alloc(limit - 8, 0xff), Buffer.from(secret)])
      const response = await fetchOnce((res) => {
        res.setHeader("Content-Type", "application/octet-stream")
        res.end(body)
      }, { BIN: secret })
      expect(response["truncated"]).toBe(true)
      expect(response["bodyEncoding"]).toBe("base64")
      const stored = Buffer.from(response["body"] as string, "base64")
      expect(stored.toString("latin1")).not.toContain(secret.slice(0, 6))
    })

    it("decodes a text body in its declared charset rather than storing it base64", async () => {
      const response = await fetchOnce((res) => {
        res.setHeader("Content-Type", "application/json; charset=windows-1252")
        res.end(Buffer.from('{"name":"Caf\xe9"}', "latin1"))
      })
      expect(response["bodyEncoding"]).toBeUndefined()
      expect(response["body"]).toEqual({ name: "Café" })
    })

    it("decodes a text body without a charset as UTF-8 with replacement characters", async () => {
      const response = await fetchOnce((res) => {
        res.setHeader("Content-Type", "text/plain")
        res.end(Buffer.from("Caf\xe9", "latin1"))
      })
      expect(response["bodyEncoding"]).toBeUndefined()
      expect(response["body"]).toBe("Caf\uFFFD")
    })
  })

  describe("continueOnFail on http-request (item 9)", () => {
    it("a per-node continueOnFail lets a non-2xx response continue down the outgoing edge", async () => {
      const { createServer } = await import("node:http")
      const server = createServer((_request, response) => {
        response.statusCode = 404
        response.end(JSON.stringify({ code: "NOT_FOUND" }))
      })
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = (server.address() as { port: number }).port
      try {
        const workflow: WorkflowGraph = {
          nodes: [
            { nodeId: "start", type: "start" },
            { nodeId: "req", type: "http-request", config: { url: `http://127.0.0.1:${port}/x`, continueOnFail: true } },
            { nodeId: "after", type: "delay", config: { duration: 0 } },
            { nodeId: "end", type: "end" },
          ],
          edges: [
            { edgeId: "e1", source: "start", target: "req" },
            { edgeId: "e2", source: "req", target: "after" },
            { edgeId: "e3", source: "after", target: "end" },
          ],
        }
        const output = await new WorkflowExecutor(makeDeps()).executeWorkflow(workflow)
        // Previously the traversal only consulted the workflow-level
        // `settings.continueOnFail` (unset here), so `after`/`end` never ran.
        expect(output.nodeStatuses["req"]).toBe("failed")
        expect(output.nodeStatuses["after"]).toBe("passed")
        expect(output.nodeStatuses["end"]).toBe("passed")
      } finally {
        server.close()
      }
    })

    it("without continueOnFail, a non-2xx still stops the branch", async () => {
      const { createServer } = await import("node:http")
      const server = createServer((_request, response) => {
        response.statusCode = 404
        response.end("{}")
      })
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = (server.address() as { port: number }).port
      try {
        const workflow: WorkflowGraph = {
          nodes: [
            { nodeId: "start", type: "start" },
            { nodeId: "req", type: "http-request", config: { url: `http://127.0.0.1:${port}/x` } },
            { nodeId: "after", type: "delay", config: { duration: 0 } },
            { nodeId: "end", type: "end" },
          ],
          edges: [
            { edgeId: "e1", source: "start", target: "req" },
            { edgeId: "e2", source: "req", target: "after" },
            { edgeId: "e3", source: "after", target: "end" },
          ],
        }
        const output = await new WorkflowExecutor(makeDeps()).executeWorkflow(workflow)
        expect(output.nodeStatuses["req"]).toBe("failed")
        expect(output.nodeStatuses["after"]).toBeUndefined()
      } finally {
        server.close()
      }
    })
  })

  describe("expectedStatus on http-request (item 9)", () => {
    it("passes and reports the match when the response matches a single expectedStatus", async () => {
      const { createServer } = await import("node:http")
      const server = createServer((_request, response) => {
        response.statusCode = 409
        response.end(JSON.stringify({ code: "NOT_ACTIVE_DOUBTFUL_STATE" }))
      })
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = (server.address() as { port: number }).port
      try {
        const workflow: WorkflowGraph = {
          nodes: [
            { nodeId: "start", type: "start" },
            { nodeId: "req", type: "http-request", config: { url: `http://127.0.0.1:${port}/x`, expectedStatus: 409 } },
            { nodeId: "end", type: "end" },
          ],
          edges: [
            { edgeId: "e1", source: "start", target: "req" },
            { edgeId: "e2", source: "req", target: "end" },
          ],
        }
        const output = await new WorkflowExecutor(makeDeps()).executeWorkflow(workflow)
        expect(output.status).toBe("passed")
        expect(output.nodeStatuses["req"]).toBe("passed")
        const result = output.results.find((r) => r.nodeId === "req")
        expect(result).toMatchObject({ expectedStatus: 409, response: { statusCode: 409 } })
      } finally {
        server.close()
      }
    })

    it("fails when the response does not match any of an expectedStatus array, even a 2xx", async () => {
      const { createServer } = await import("node:http")
      const server = createServer((_request, response) => {
        response.statusCode = 200
        response.end(JSON.stringify({ ok: true }))
      })
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = (server.address() as { port: number }).port
      try {
        const workflow: WorkflowGraph = {
          nodes: [
            { nodeId: "start", type: "start" },
            { nodeId: "req", type: "http-request", config: { url: `http://127.0.0.1:${port}/x`, expectedStatus: [409, 422] } },
            { nodeId: "end", type: "end" },
          ],
          edges: [
            { edgeId: "e1", source: "start", target: "req" },
            { edgeId: "e2", source: "req", target: "end" },
          ],
        }
        const output = await new WorkflowExecutor(makeDeps()).executeWorkflow(workflow)
        expect(output.status).toBe("failed")
        expect(output.nodeStatuses["req"]).toBe("failed")
      } finally {
        server.close()
      }
    })

    it("is orthogonal to continueOnFail: an unmatched expectedStatus still fails the node, and continueOnFail decides whether the branch continues", async () => {
      const { createServer } = await import("node:http")
      const server = createServer((_request, response) => {
        response.statusCode = 200
        response.end("{}")
      })
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      const port = (server.address() as { port: number }).port
      try {
        const workflow: WorkflowGraph = {
          nodes: [
            { nodeId: "start", type: "start" },
            {
              nodeId: "req",
              type: "http-request",
              config: { url: `http://127.0.0.1:${port}/x`, expectedStatus: 409, continueOnFail: true },
            },
            { nodeId: "after", type: "delay", config: { duration: 0 } },
            { nodeId: "end", type: "end" },
          ],
          edges: [
            { edgeId: "e1", source: "start", target: "req" },
            { edgeId: "e2", source: "req", target: "after" },
            { edgeId: "e3", source: "after", target: "end" },
          ],
        }
        const output = await new WorkflowExecutor(makeDeps()).executeWorkflow(workflow)
        expect(output.status).toBe("failed")
        expect(output.nodeStatuses["req"]).toBe("failed")
        expect(output.nodeStatuses["after"]).toBe("passed")
      } finally {
        server.close()
      }
    })

    it("echoes expectedStatus on a transport error so a negative test stays legible", async () => {
      const workflow: WorkflowGraph = {
        nodes: [
          { nodeId: "start", type: "start" },
          { nodeId: "req", type: "http-request", config: { url: `http://127.0.0.1:${1}`, expectedStatus: 409, continueOnFail: true } },
          { nodeId: "after", type: "delay", config: { duration: 0 } },
          { nodeId: "end", type: "end" },
        ],
        edges: [
          { edgeId: "e1", source: "start", target: "req" },
          { edgeId: "e2", source: "req", target: "after" },
          { edgeId: "e3", source: "after", target: "end" },
        ],
      }
      const output = await new WorkflowExecutor(makeDeps()).executeWorkflow(workflow)
      const result = output.results.find((r) => r.nodeId === "req")
      expect(result?.status).toBe("failed")
      expect(result).toMatchObject({ expectedStatus: 409 })
    })
  })
})
