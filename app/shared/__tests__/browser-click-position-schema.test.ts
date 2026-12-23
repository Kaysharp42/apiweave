import { describe, expect, it } from "vitest"
import { BrowserClickPositionSchema, BrowserNodeDataSchema } from "../zod-schemas/BrowserNodeDataSchema"

const locator = { kind: "role", role: "button", name: "Draw" } as const

describe("BrowserClickPositionSchema", () => {
  it("accepts a measured position on the element", () => {
    expect(
      BrowserClickPositionSchema.safeParse({
        status: "measured",
        x: 20,
        y: 50,
        width: 300,
        height: 150,
      }).success,
    ).toBe(true)
  })

  it.each([
    ["negative x", { x: -1 }],
    ["negative y", { y: -1 }],
    ["non-finite x", { x: Number.NaN }],
    ["infinite y", { y: Number.POSITIVE_INFINITY }],
    ["zero width", { width: 0 }],
    ["negative height", { height: -10 }],
    ["fractional client width", { width: 300.5 }],
    ["fractional client height", { height: 150.5 }],
    ["infinite width", { width: Number.POSITIVE_INFINITY }],
    ["x at the right edge", { x: 300 }],
    ["x past the right edge", { x: 301 }],
    ["y at the bottom edge", { y: 150 }],
    ["y past the bottom edge", { y: 151 }],
    ["an extra field", { reason: "zoomed" }],
  ])("rejects measured position with %s", (_label, patch) => {
    expect(
      BrowserClickPositionSchema.safeParse({
        status: "measured",
        x: 20,
        y: 50,
        width: 300,
        height: 150,
        ...patch,
      }).success,
    ).toBe(false)
  })

  it("requires width and height for a measured position", () => {
    expect(
      BrowserClickPositionSchema.safeParse({ status: "measured", x: 20, y: 50, width: 300 }).success,
    ).toBe(false)
    expect(
      BrowserClickPositionSchema.safeParse({ status: "measured", x: 20, y: 50, height: 150 }).success,
    ).toBe(false)
  })

  it.each(["size-unread", "transformed", "zoomed", "not-canvas"] as const)(
    "accepts an unmeasured position with reason %s",
    (reason) => {
      expect(
        BrowserClickPositionSchema.safeParse({ status: "unmeasured", x: 20, y: 50, reason }).success,
      ).toBe(true)
    },
  )

  it("accepts finite unmeasured coordinates outside the viewport", () => {
    expect(
      BrowserClickPositionSchema.safeParse({ status: "unmeasured", x: -1.5, y: 50, reason: "transformed" }).success,
    ).toBe(true)
  })

  it.each([
    ["non-finite x", { x: Number.NaN }],
    ["infinite y", { y: Number.NEGATIVE_INFINITY }],
    ["missing reason", { reason: undefined }],
    ["unknown reason", { reason: "scrolled" }],
    ["measured size on an unmeasured position", { width: 100, height: 100 }],
    ["an extra field", { width: 100 }],
  ])("rejects unmeasured position with %s", (_label, patch) => {
    expect(
      BrowserClickPositionSchema.safeParse({
        status: "unmeasured",
        x: 20,
        y: 50,
        reason: "zoomed",
        ...patch,
      }).success,
    ).toBe(false)
  })

  it("rejects an unknown status", () => {
    expect(
      BrowserClickPositionSchema.safeParse({ status: "centre", x: 20, y: 50, reason: "zoomed" }).success,
    ).toBe(false)
  })
})

describe("BrowserNodeDataSchema click position", () => {
  it("accepts ordinary clicks without a position", () => {
    expect(BrowserNodeDataSchema.safeParse({ action: "click", locator }).success).toBe(true)
  })

  it.each([
    { status: "measured", x: 20, y: 50, width: 300, height: 150 },
    { status: "unmeasured", x: 20, y: 50, reason: "size-unread" },
  ])("accepts a click with position %j", (position) => {
    expect(BrowserNodeDataSchema.safeParse({ action: "click", locator, position }).success).toBe(true)
  })

  it("rejects a click whose position is invalid", () => {
    expect(
      BrowserNodeDataSchema.safeParse({
        action: "click",
        locator,
        position: { status: "measured", x: 300, y: 50, width: 300, height: 150 },
      }).success,
    ).toBe(false)
    expect(
      BrowserNodeDataSchema.safeParse({
        action: "click",
        locator,
        position: { status: "unmeasured", x: 20, y: 50 },
      }).success,
    ).toBe(false)
  })

  it("does not accept position on another action", () => {
    expect(
      BrowserNodeDataSchema.safeParse({
        action: "hover",
        locator,
        position: { status: "measured", x: 20, y: 50, width: 300, height: 150 },
      }).success,
    ).toBe(false)
  })
})
