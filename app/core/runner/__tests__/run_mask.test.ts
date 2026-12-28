import { describe, expect, it } from "vitest"
import { maskOwn, ReportInputShape, StoredRunShape } from "../run_mask"
import { createSecretMasker } from "../secret_masker"

// The secret is part of an id here, and of text that stands in the program's own places.
const own = { mask: createSecretMasker(["shiny"]), ids: new Set(["shiny-node"]) }

describe("maskOwn", () => {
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
