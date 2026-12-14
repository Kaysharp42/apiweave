import { describe, expect, it } from "vitest"
import { NodeEvidenceSchema } from "../zod-schemas/NodeEvidenceSchema"
import { RunResultSchema } from "../zod-schemas/RunResultSchema"
import { SentCookieSchema } from "../zod-schemas/SentCookieSchema"

describe("sent cookies schema", () => {
  it("is a name and a jar|node source, nothing else", () => {
    expect(SentCookieSchema.parse({ name: "sid", source: "jar" })).toEqual({ name: "sid", source: "jar" })
    expect(SentCookieSchema.parse({ name: "sid", source: "node" })).toEqual({ name: "sid", source: "node" })
    expect(SentCookieSchema.safeParse({ name: "sid", source: "header" }).success).toBe(false)
    expect(SentCookieSchema.safeParse({ name: "", source: "jar" }).success).toBe(false)
  })

  it("has no place for a cookie value", () => {
    expect(SentCookieSchema.safeParse({ name: "sid", source: "jar", value: "s3cr3t" }).success).toBe(false)
  })

  it("is optional on a run result, and empty means none were sent", () => {
    const base = { nodeId: "me", status: "passed", duration: 1 }
    expect(RunResultSchema.parse(base)).not.toHaveProperty("sentCookies")
    expect(RunResultSchema.parse({ ...base, sentCookies: [] }).sentCookies).toEqual([])
    expect(RunResultSchema.safeParse({ ...base, sentCookies: [{ name: "sid", source: "jar", value: "x" }] }).success).toBe(false)
  })

  it("rides a node's request evidence", () => {
    const evidence = {
      nodeId: "me",
      status: "failed",
      durationMs: 1,
      secretRefs: [],
      unresolvedPlaceholders: [],
      hasError: false,
      request: { method: "GET", url: "https://example.test/", sentCookies: [{ name: "sid", source: "node" }] },
      omittedSections: [],
      budgetOmitted: false,
    }
    expect(NodeEvidenceSchema.parse(evidence).request?.sentCookies).toEqual([{ name: "sid", source: "node" }])
    expect(NodeEvidenceSchema.safeParse({ ...evidence, request: { ...evidence.request, sentCookies: [{ name: "sid", source: "jar", value: "x" }] } }).success).toBe(false)
  })
})
