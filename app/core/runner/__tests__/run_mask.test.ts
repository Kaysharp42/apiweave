import type { z } from "zod"
import { describe, expect, it } from "vitest"
import { WorkflowSchema } from "@shared/zod-schemas/WorkflowSchema"
import { ExecutorOutputShape, maskOwn, ProgressEventShape, ReportInputShape, StoredRunShape } from "../run_mask"
import { createSecretMasker } from "../secret_masker"

// The secret is part of an id here, and of text that stands in the program's own places.
const own = { mask: createSecretMasker(["shiny"]), ids: new Set(["shiny-node"]) }

/*
 * Where somebody else's data stands. It may look just like the program's own,
 * with the same field names, words and ids, and is masked all the same.
 */
const PIN = 12345678
const LOOKS_LIKE_OURS = { status: "passed", nodeId: "passed-node", "passed-node": "status", screenshotArtifactId: "status", results: [{ status: "passed" }], pin: PIN }
/** The same masked: a number is a secret only where the program holds data. */
const hidden = (numbers: boolean) => ({
  "<SECRET>": "<SECRET>", nodeId: "<SECRET>-node", "<SECRET>-node": "<SECRET>", screenshotArtifactId: "<SECRET>", results: [{ "<SECRET>": "<SECRET>" }], pin: numbers ? "<SECRET>" : PIN,
})

const step = (fields: object) => ({ results: [{ nodeId: "passed-node", status: "passed", ...fields }] })
const answer = (fields: object) => step({ response: { statusCode: 200, ...fields } })

type Place = readonly [where: string, shape: z.ZodType, around: (data: unknown) => unknown, numbers: boolean]
const PLACES: readonly Place[] = [
  ["a response body", StoredRunShape, (data) => answer({ body: data }), true],
  ["response headers", StoredRunShape, (data) => answer({ headers: data }), false],
  ["response trailers", StoredRunShape, (data) => answer({ trailers: data }), false],
  ["a response field that no shape names", StoredRunShape, (data) => answer({ newest: data }), false],
  ["request headers", StoredRunShape, (data) => step({ request: { method: "GET", headers: data } }), false],
  ["a request body that is not a form", StoredRunShape, (data) => step({ request: { method: "POST", body: data } }), false],
  ["a result field that no shape names", StoredRunShape, (data) => step({ newest: data }), false],
  ["a result field named body", StoredRunShape, (data) => step({ body: data }), true],
  ["a run field that no shape names", StoredRunShape, (data) => ({ newest: data }), false],
  ["a run field named extractedVariables", StoredRunShape, (data) => ({ extractedVariables: data }), true],
  ["the variables of a run", StoredRunShape, (data) => ({ variables: data }), true],
  ["extracted variables", ExecutorOutputShape, (data) => ({ status: "passed", extractedVariables: data }), true],
  ["outputs", ExecutorOutputShape, (data) => ({ status: "passed", outputs: data }), false],
  ["the variables of a workflow", WorkflowSchema, (data) => ({ variables: data }), true],
  ["node templates", WorkflowSchema, (data) => ({ nodeTemplates: [data] }), false],
  ["an expected value", WorkflowSchema, (data) => ({ nodes: [{ nodeId: "passed-node", type: "assertion", config: { assertions: [{ expectedValue: data }] } }] }), false],
  ["the body in a node result event", ProgressEventShape, (data) => ({ kind: "node.result", nodeId: "passed-node", result: { response: { body: data } } }), true],
  ["the body of a load run's first failure", ReportInputShape, (data) => ({ kind: "load", loadRun: { firstFailures: { "passed-node": { response: { body: data } } } } }), true],
]

describe("maskOwn", () => {
  it.each(PLACES)("masks all of %s", (_where, shape, around, numbers) => {
    const mask = createSecretMasker(["status", "passed", String(PIN)])
    const masked = maskOwn({ mask, ids: new Set(["passed-node"]) }, around(LOOKS_LIKE_OURS), shape)
    expect(masked).toStrictEqual(around(hidden(numbers)))
  })

  it("masks a field that no shape names also when every object has one of that name", () => {
    const mask = createSecretMasker(["valueOf"])
    expect(maskOwn({ mask, ids: new Set<string>() }, { valueOf: "valueOf" }, StoredRunShape)).toEqual({ "<SECRET>": "<SECRET>" })
  })

  it("takes an id only in a field that holds one, and of an edge its two ends", () => {
    const ids = new Set(["shiny-node"])
    const workflow = {
      nodes: [
        { nodeId: "shiny-node", type: "grpc", config: { target: "shiny-node", source: "shiny-node" } },
        { nodeId: "shiny-node", type: "http-request", config: { auth: { type: "oauth2", oauth2: { clientId: "shiny-node" } }, openapi: { operationId: "shiny-node" } } },
      ],
      edges: [{ edgeId: "e1", source: "shiny-node", target: "shiny-node" }],
    }
    const masked = JSON.stringify(maskOwn({ mask: own.mask, ids }, workflow, WorkflowSchema))
    expect(masked.match(/shiny-node/g)).toHaveLength(4)
    expect(masked).toContain('"edges":[{"edgeId":"e1","source":"shiny-node","target":"shiny-node"}]')
    expect(masked.match(/<SECRET>-node/g)).toHaveLength(4)
  })

  it("keeps the ids of a step's pictures, which only the program makes", () => {
    const run = { results: [{ browser: { action: "click", screenshotArtifactId: "shiny-1", footageArtifactId: "shiny-2" } }] }
    expect(maskOwn(own, run, StoredRunShape)).toEqual(run)
  })

  it("leaves a time alone where one belongs, and only a time", () => {
    const mask = createSecretMasker(["2026"])
    const time = "2026-05-01T10:20:30.000Z"
    const run = step({ startedAt: time, completedAt: time, response: { body: time } })
    expect(maskOwn({ mask, ids: new Set(["passed-node"]) }, run, StoredRunShape)).toEqual(step({ startedAt: time, completedAt: time, response: { body: "<SECRET>-05-01T10:20:30.000Z" } }))
    expect(maskOwn({ mask, ids: new Set<string>() }, { startedAt: time }, ExecutorOutputShape)).toEqual({ startedAt: time })
    expect(maskOwn({ mask, ids: new Set<string>() }, { startedAt: "in 2026" }, ExecutorOutputShape)).toEqual({ startedAt: "in <SECRET>" })
  })

  it("keeps a gRPC status by name and the fields of a SOAP fault", () => {
    const mask = createSecretMasker(["UNAVAILABLE", "code", "reason"])
    const run = answer({ status: "UNAVAILABLE", statusMessage: "UNAVAILABLE", fault: { code: "code", reason: "reason" } })
    expect(maskOwn({ mask, ids: new Set<string>() }, run, StoredRunShape).results[0]).toMatchObject({
      response: { status: "UNAVAILABLE", statusMessage: "<SECRET>", fault: { code: "<SECRET>", reason: "<SECRET>" } },
    })
  })

  it("keeps the fields of a form and the method of a request", () => {
    const mask = createSecretMasker(["PATCH", "name", "value"])
    const run = step({ request: { method: "PATCH", body: [{ name: "name", value: "value" }] } })
    expect(maskOwn({ mask, ids: new Set<string>() }, run, StoredRunShape).results[0]).toMatchObject({
      request: { method: "PATCH", body: [{ name: "<SECRET>", value: "<SECRET>" }] },
    })
  })

  it("masks what the shape does not name, its name included", () => {
    const run = { shinyNewField: "shiny", results: [{ newest: { shiny: "shiny" }, error: "shiny" }] }
    expect(maskOwn(own, run, StoredRunShape)).toEqual({
      "<SECRET>NewField": "<SECRET>",
      results: [{ newest: { "<SECRET>": "<SECRET>" }, error: "<SECRET>" }],
    })
  })

  it("keeps a word of the program's only as it is written", () => {
    const masked = maskOwn({ mask: createSecretMasker(["pass"]), ids: new Set<string>() }, { status: "passed", results: [{ status: "passed by" }] }, StoredRunShape)
    expect(masked).toEqual({ status: "<SECRET>ed", results: [{ status: "<SECRET>ed by" }] })
    expect(maskOwn({ mask: createSecretMasker(["comp"]), ids: new Set<string>() }, { status: "completed", error: "completed" }, StoredRunShape))
      .toEqual({ status: "completed", error: "<SECRET>leted" })
  })

  it("notes the kind of a failure only where masking changes the words it is read from", () => {
    const run = { results: [{ error: "Sub-workflow Pay failed" }, { error: "Request timed out after 5s" }] }
    expect(maskOwn({ mask: createSecretMasker(["fail"]), ids: new Set<string>() }, run, StoredRunShape).results).toStrictEqual([
      { error: "Sub-workflow Pay <SECRET>ed", errorKind: "called_workflow" },
      { error: "Request timed out after 5s" },
    ])
  })

  it("keeps the words that a report reads back from plain strings", () => {
    const mask = createSecretMasker(["assert", "expect"])
    const input = { kind: "load", title: "assert", loadRun: { nodeStats: [{ type: "assertion", label: "assertion" }], firstFailures: { n: { browser: { action: "expect-url" } } } } }
    expect(maskOwn({ mask, ids: new Set<string>() }, input, ReportInputShape)).toEqual({
      kind: "load",
      title: "<SECRET>",
      loadRun: { nodeStats: [{ type: "assertion", label: "<SECRET>ion" }], firstFailures: { n: { browser: { action: "expect-url" } } } },
    })
  })

  it("keeps the names of a request and a response, and masks what they hold", () => {
    const mask = createSecretMasker(["head", "Code"])
    const run = { results: [{ request: { method: "GET", headers: { "x-head": "Code" } }, response: { statusCode: 200, headers: { "x-head": "Code" } } }] }
    expect(maskOwn({ mask, ids: new Set<string>() }, run, StoredRunShape)).toEqual({
      results: [{ request: { method: "GET", headers: { "x-<SECRET>": "<SECRET>" } }, response: { statusCode: 200, headers: { "x-<SECRET>": "<SECRET>" } } }],
    })
  })

  it("keeps an id only where an id belongs, and only one that the run knows", () => {
    const run = {
      nodeStatuses: { "shiny-node": { status: "passed", message: "shiny-node" }, "shiny-other": {} },
      failedNodes: ["shiny-node", "shiny-other"],
      results: [{ nodeId: "shiny-node", secretRefs: ["shiny-node"] }, { nodeId: "shiny-other" }],
    }
    expect(maskOwn(own, run, StoredRunShape)).toEqual({
      nodeStatuses: { "shiny-node": { status: "passed", message: "<SECRET>-node" }, "<SECRET>-other": {} },
      failedNodes: ["shiny-node", "<SECRET>-other"],
      results: [{ nodeId: "shiny-node", secretRefs: ["<SECRET>-node"] }, { nodeId: "<SECRET>-other" }],
    })
  })
})
