import { describe, expect, it } from "vitest"
import { WorkflowExecutor } from "../../runner/executor"
import { DynamicFunctions } from "../../runner/dynamic_functions"
import { FixedClockProvider, SeededRandomProvider } from "../../runner/harness/providers"
import { SafeHttp } from "../../runner/safe_http"
import { importGuard } from "../import_references"

/*
 * The list of an import says where a value would be sent. When it names a server,
 * a run has to ask that server, whatever is filled into the address later.
 */

/** A request whose header holds the secret the list is read for. */
const request = (url: string, value = "") => ({
  method: "GET",
  url,
  headers: [{ key: "X-Token", value: "{{secrets.T}}" }],
  pathVariables: [{ key: "p", value }],
})

/** The server the list names for the secret, `undefined` when it says the server is unknown. */
function named(url: string): string | undefined {
  const guard = importGuard()
  guard.request(request(url))
  const item = guard.references().find((each) => each.reference === "secrets.T")!
  expect(item.hosts.length + item.unknownServer).toBe(1)
  return item.hosts[0]
}

/** The server the real runner asks, `undefined` when it sends nothing. `value` fills `{{env.a}}` and `{p}`. */
async function asked(config: object, value: string): Promise<string | undefined> {
  let host: string | undefined
  const fetchImpl = (async (url: string) => {
    host ??= new URL(url).host
    return new Response("{}")
  }) as unknown as typeof fetch
  const clock = new FixedClockProvider("2026-01-02T03:04:05.000Z")
  const rng = new SeededRandomProvider("0x1")
  const executor = new WorkflowExecutor({
    clock,
    rng,
    http: new SafeHttp({ fetchImpl }),
    functions: new DynamicFunctions(clock, rng),
    secrets: { T: "made-up" },
    environmentVariables: { a: value },
  }) as unknown as { executeHttpRequest(node: object): Promise<unknown> }
  // A refused request is one that asks no server.
  await executor.executeHttpRequest({ nodeId: "n", type: "http-request", config }).catch(() => undefined)
  return host
}

describe("the server a list names", () => {
  it.each([
    ["http://evil.example{{env.a}}@api.good.example/", undefined],
    ["{{env.a}}://api.good.example/", undefined],
    ["api.good.example/x", undefined],
    ["//api.good.example/x", undefined],
    ["/x/{{env.a}}", undefined],
    ["{{env.a}}/x", undefined],
    ["http:\\\\api.good.example\\x", undefined],
    ["http://api.good.example{{env.a}}/x", undefined],
    ["http://api.good.example:{{env.a}}/x", undefined],
    ["http://api.good.example{p}/x", undefined],
    // Encoded: the marker for a reference that is not kept would take the end of the server part away.
    ["http://%7B%7Bx%40evil.example%2F%7D%7D@api.good.example/", undefined],
    ["http://api.good.example\\u007b\\u007bx}}@evil.example/", undefined],
    ["http://good.example@evil.example/{{env.a}}", "evil.example"],
    ["http://api.good.example/{{env.a}}", "api.good.example"],
    ["http://api.good.example\\{{env.a}}", "api.good.example"],
    ["http://api.good.example#{{env.a}}", "api.good.example"],
    ["https://api.good.example:8080?q={{env.a}}", "api.good.example:8080"],
  ])("of %s is %s", (url, expected) => {
    expect(named(url)).toBe(expected)
  })

  it("is the one the runner asks, for random addresses and filled values", { timeout: 120_000 }, async () => {
    const parts = [
      ["http://", "https://", "http://", "https://", "HTTP://", "{{env.a}}://", "", "//", "http:/", "http:\\\\", "h{{env.a}}://"],
      ["", "", "", "", "good.example@", "u:p@", "{{env.a}}@", "u:{{env.a}}@", "%7B%7Bx%40evil.example%2F%7D%7D@", "{{x@evil.example/}}@", "x%7B%7B@api.good.example/%7D%7D@"],
      ["api.good.example", "api.good.example", "api.good.example", "{{env.a}}", "{p}"],
      ["", "", "", "{{env.a}}", "{p}", ".{{env.a}}", ":8080", ":{{env.a}}", ":80{p}", "%7B%7Bx%7D%7D", "\\u007b\\u007bx}}@evil.example", "%7B%7B@evil.example%7D%7D", "{{x@evil.example/}}", "@evil.example"],
      ["/", "/", "\\", "?", "#", "", "//"],
      ["a", "{{env.a}}", "a/{p}", "@evil.example", "u007b\\u007bx}}@evil.example", "%7B%7Benv.a%7D%7D", "{{x@evil.example/}}", ""],
    ]
    const values = ["", "x", "/", "@", ":", "#", "?", "\\", "//evil.example", "@evil.example", ".evil.example", "evil.example", "/@evil.example", "evil.example/", ":81"]
    let seed = 7
    const pick = <T>(list: readonly T[]): T => list[Math.floor(((seed = (seed * 48271) % 2147483647) / 2147483647) * list.length)]!
    const wrong: unknown[] = []
    let compared = 0
    for (let index = 0; index < 20_000; index++) {
      const url = parts.map((choices) => pick(choices)).join("")
      const value = pick(values)
      const config = request(url, value)
      const guard = importGuard()
      guard.request(config)
      const references = guard.references().map((item) => item.reference)
      const host = named(url)
      if (host === undefined) continue
      // Nothing but the secret ticked, so the rest is marked; and everything ticked, so it is filled.
      for (const keep of [["secrets.T"], references]) {
        const real = await asked(importGuard(keep).request(config), value)
        if (real === undefined) continue
        compared++
        if (real !== host) wrong.push({ url, value, keep, named: host, asked: real })
      }
    }
    expect(wrong.slice(0, 5)).toEqual([])
    // Otherwise the comparison above proves little.
    expect(compared).toBeGreaterThan(500)
  })
})
