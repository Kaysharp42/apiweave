import { describe, expect, it } from "vitest"
import {
  BrowserNeedsReviewReasonSchema,
  BrowserNodeDataSchema,
} from "../zod-schemas/BrowserNodeDataSchema"

const locator = { kind: "role", role: "button", name: "Upload" } as const

describe("BrowserNeedsReviewReasonSchema", () => {
  it.each([
    "upload",
    "image-map",
    "popup",
    "unsupported-check",
    "click-unmeasured",
    "processing-error",
    "unsupported-action",
    "delivery-unproven",
    "input-before-recorder",
  ] as const)(
    "accepts reason %s",
    (reason) => {
      expect(BrowserNeedsReviewReasonSchema.safeParse(reason).success).toBe(true)
    },
  )

  it.each(["", "unknown", "upload ", "UPLOAD"])("rejects unknown reason %j", (reason) => {
    expect(BrowserNeedsReviewReasonSchema.safeParse(reason).success).toBe(false)
  })
})

describe("BrowserNodeDataSchema needs-review", () => {
  it("accepts needs-review with a locator", () => {
    expect(
      BrowserNodeDataSchema.safeParse({
        action: "needs-review",
        reason: "upload",
        locator,
      }).success,
    ).toBe(true)
  })

  it("accepts needs-review without a locator", () => {
    expect(
      BrowserNodeDataSchema.safeParse({
        action: "needs-review",
        reason: "popup",
      }).success,
    ).toBe(true)
  })

  it.each([
    "upload",
    "image-map",
    "popup",
    "unsupported-check",
    "click-unmeasured",
    "processing-error",
    "unsupported-action",
    "delivery-unproven",
    "input-before-recorder",
  ] as const)(
    "accepts needs-review with reason %s",
    (reason) => {
      expect(
        BrowserNodeDataSchema.safeParse({
          action: "needs-review",
          reason,
          locator,
          timeoutMs: 5000,
          description: "Recorded step needing attention",
          continueOnFail: true,
        }).success,
      ).toBe(true)
    },
  )

  it.each(["delivery-unproven", "input-before-recorder"] as const)(
    "accepts needs-review with reason %s and no locator",
    (reason) => {
      expect(
        BrowserNodeDataSchema.safeParse({
          action: "needs-review",
          reason,
        }).success,
      ).toBe(true)
    },
  )

  it("rejects an unknown reason", () => {
    expect(
      BrowserNodeDataSchema.safeParse({
        action: "needs-review",
        reason: "scrolled",
        locator,
      }).success,
    ).toBe(false)
  })

  it("rejects a missing reason", () => {
    expect(
      BrowserNodeDataSchema.safeParse({
        action: "needs-review",
        locator,
      }).success,
    ).toBe(false)
  })

  it("rejects free text in reason", () => {
    expect(
      BrowserNodeDataSchema.safeParse({
        action: "needs-review",
        reason: "upload /home/alice/private.txt",
        locator,
      }).success,
    ).toBe(false)
  })

  it("rejects an extra key", () => {
    expect(
      BrowserNodeDataSchema.safeParse({
        action: "needs-review",
        reason: "upload",
        locator,
        url: "https://example.com",
      }).success,
    ).toBe(false)
  })

  it("rejects an invalid locator", () => {
    expect(
      BrowserNodeDataSchema.safeParse({
        action: "needs-review",
        reason: "upload",
        locator: { kind: "role", role: "not-a-role" },
      }).success,
    ).toBe(false)
  })
})
