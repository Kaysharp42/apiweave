import { describe, expect, it } from "vitest";
import { BrowserNodeDataSchema } from "@shared/zod-schemas/BrowserNodeDataSchema";
import { browserStepSummary, configFromDraft, draftFromConfig, emptyDraft, needsReviewReasonText } from "../browserStep";

const role = { kind: "role", role: "button", name: "Sign in" } as const;

describe("browser step draft", () => {
  it.each([
    { action: "navigate", url: "{{env.BASE_URL}}/login" },
    { action: "fill", locator: { kind: "label", value: "Password" }, value: "{{secrets.TEST_PASSWORD}}" },
    { action: "click", locator: role, clickCount: 2, modifiers: ["Shift"], dialog: "accept" },
    { action: "press", locator: { kind: "testId", value: "search" }, key: "Enter" },
    { action: "press", key: "Escape" },
    { action: "select", locator: { kind: "label", value: "Plan" }, values: ["Pro"] },
    { action: "expect-visible", locator: role, visible: false },
    { action: "expect-text", locator: { kind: "role", role: "heading" }, text: "Welcome", match: "equals", timeoutMs: 5000 },
    { action: "expect-url", url: "/dashboard", match: "contains" },
    { action: "expect-value", locator: { kind: "label", value: "Query" }, value: "abc" },
    { action: "expect-value", locator: { kind: "label", value: "Query" }, value: "ab", match: "contains" },
    { action: "click", locator: role, position: { status: "measured", x: 20, y: 50, width: 300, height: 150 } },
    { action: "needs-review", reason: "upload", locator: { kind: "label", value: "Receipt" } },
    { action: "needs-review", reason: "popup" },
    { action: "needs-review", reason: "click-unmeasured", locator: role, timeoutMs: 5000, description: "Check the target", continueOnFail: true },
    { action: "needs-review", reason: "processing-error", locator: role },
    { action: "needs-review", reason: "unsupported-action", locator: role },
    { action: "needs-review", reason: "delivery-unproven" },
    { action: "needs-review", reason: "input-before-recorder" },
    { action: "extract", locator: { kind: "css", value: "a.order" }, from: "attribute", attribute: "data-id", variable: "orderId" },
    { action: "extract", from: "title", variable: "pageTitle", description: "Remember the title", continueOnFail: true },
  ])("round-trips %j unchanged", (config) => {
    expect(configFromDraft(draftFromConfig(config))).toEqual(config);
    expect(BrowserNodeDataSchema.safeParse(config).success).toBe(true);
  });

  it("never coerces a needs-review step to click", () => {
    const config = { action: "needs-review", reason: "popup", timeoutMs: 5000 };
    const draft = draftFromConfig(config);
    expect(draft.action).toBe("needs-review");
    expect(draft.needsReviewReason).toBe("popup");
    expect(draft.needsReviewHasLocator).toBe(false);
    expect(configFromDraft(draft)).toEqual(config);
  });

  it("explains every needs-review reason in plain words", () => {
    for (const reason of [
      "upload",
      "image-map",
      "popup",
      "unsupported-check",
      "click-unmeasured",
      "processing-error",
      "unsupported-action",
      "delivery-unproven",
      "input-before-recorder",
    ] as const) {
      expect(needsReviewReasonText(reason)).not.toBe("");
    }
    expect(needsReviewReasonText("processing-error")).toContain("Re-record");
    expect(needsReviewReasonText("unsupported-action")).toContain("Replace");
    expect(needsReviewReasonText("unsupported-action")).toContain("Delete");
    expect(needsReviewReasonText("delivery-unproven")).toBe(
      "The recording may have missed actions before it ended. Compare the steps with what you did, then delete this step or re-record from it.",
    );
    expect(needsReviewReasonText("input-before-recorder")).toBe(
      "The page received input before the recorder was listening, so the action was not captured. Compare the steps with what you did, then delete this step or re-record from it.",
    );
  });

  it("keeps what narrows a half-typed locator, so the step cannot match more than it did", () => {
    const within = { kind: "role", role: "row", has: [{ text: "A02", column: "Order" }] };
    const reopened = (locator: unknown): unknown => draftFromConfig({ action: "click", locator }).locator;
    expect(reopened({ ...role, name: "", under: "Orders", within })).toEqual({ ...role, name: "", under: "Orders", within });
    expect(reopened({ ...role, within: { ...within, has: [...within.has, { text: "" }] } })).toEqual({ ...role, within });
  });

  it("keeps a half-typed locator when the panel reopens", () => {
    const draft = draftFromConfig({ action: "click", locator: { kind: "role", role: "link", name: "" } });
    expect(draft.locator).toEqual({ kind: "role", role: "link", name: "" });
    expect(draftFromConfig({ action: "fill", locator: { kind: "label", value: "" }, value: "" }).locator).toEqual({ kind: "label", value: "" });
  });

  it("keeps the locator when the action changes, and stores only the new action's fields", () => {
    const draft = { ...draftFromConfig({ action: "click", locator: role, dialog: "accept" }), action: "fill" as const, value: "hello" };
    expect(configFromDraft(draft)).toEqual({ action: "fill", locator: role, value: "hello" });
  });

  it("compares a field value whole unless the step says otherwise", () => {
    expect(draftFromConfig({ action: "expect-value", value: "x" }).match).toBe("equals");
    expect(draftFromConfig({ action: "expect-text", text: "x" }).match).toBe("contains");
    expect(browserStepSummary({ action: "expect-value", value: "x", match: "matches" }).operation).toBe("expect value matches");
  });

  it("starts a new step from defaults for a missing or unknown config", () => {
    expect(draftFromConfig(undefined)).toEqual(emptyDraft("click"));
    expect(draftFromConfig({ action: "teleport" }).action).toBe("click");
    expect(draftFromConfig(undefined).position).toBeUndefined();
  });

  it("omits position from an ordinary click", () => {
    expect(configFromDraft(emptyDraft("click"))).toEqual({ action: "click", locator: { kind: "role", role: "button", name: "" } });
    expect(draftFromConfig({ action: "click", locator: role }).position).toBeUndefined();
  });

  it("keeps an invalid stored position instead of turning the click into a centre click", () => {
    const invalid = { action: "click", locator: role, position: { status: "measured", x: 300, y: 50, width: 300, height: 150 } };
    expect(configFromDraft(draftFromConfig(invalid))).toEqual(invalid);
  });

  it("keeps a recorded scroll place and writes or removes it only on an element step", () => {
    const recorded = draftFromConfig({ action: "click", locator: role, scrollTo: 0.37 });
    expect(recorded.scrollTo).toBe(0.37);
    expect(configFromDraft({ ...recorded, scrollTo: 0.5 })).toEqual({ action: "click", locator: role, scrollTo: 0.5 });
    expect(configFromDraft({ ...recorded, scrollTo: null })).toEqual({ action: "click", locator: role });
    const pagePress = draftFromConfig({ action: "press", key: "Enter" });
    expect(configFromDraft({ ...pagePress, scrollTo: 0.5 })).toEqual({ action: "press", key: "Enter" });
    const elementPress = draftFromConfig({ action: "press", locator: { kind: "testId", value: "search" }, key: "Enter" });
    expect(configFromDraft({ ...elementPress, scrollTo: 0.5 })).toEqual({
      action: "press",
      locator: { kind: "testId", value: "search" },
      key: "Enter",
      scrollTo: 0.5,
    });
  });

  it("stores position only on click, leaving other actions unaffected", () => {
    const draft = { ...draftFromConfig({ action: "click", locator: role, position: { status: "measured", x: 20, y: 50, width: 300, height: 150 } }), action: "fill" as const, value: "hello" };
    expect(configFromDraft(draft)).toEqual({ action: "fill", locator: role, value: "hello" });
  });

  it("shows a positioned click's point in its summary", () => {
    expect(
      browserStepSummary({
        action: "click",
        locator: role,
        position: { status: "measured", x: 20, y: 50, width: 300, height: 150 },
      }),
    ).toEqual({ operation: "click", argument: "at 20, 50" });
    expect(browserStepSummary({ action: "needs-review", reason: "upload" })).toEqual({
      operation: "needs review",
      argument: "file upload",
    });
    expect(browserStepSummary({ action: "needs-review", reason: "processing-error" })).toEqual({
      operation: "needs review",
      argument: "processing error",
    });
    expect(browserStepSummary({ action: "needs-review", reason: "unsupported-action" })).toEqual({
      operation: "needs review",
      argument: "unsupported action",
    });
    expect(browserStepSummary({ action: "needs-review", reason: "delivery-unproven" })).toEqual({
      operation: "needs review",
      argument: "recording may be incomplete",
    });
    expect(browserStepSummary({ action: "needs-review", reason: "input-before-recorder" })).toEqual({
      operation: "needs review",
      argument: "input before recording",
    });
  });
});

describe("browserStepSummary", () => {
  it("describes the step in one line", () => {
    expect(browserStepSummary({ action: "click", locator: role })).toEqual({ operation: "click", argument: "getByRole('button', { name: 'Sign in' })" });
    expect(browserStepSummary({ action: "navigate", url: "{{env.BASE_URL}}/login" })).toEqual({ operation: "open", argument: "{{env.BASE_URL}}/login" });
    expect(browserStepSummary({ action: "extract", from: "url", variable: "next" })).toEqual({ operation: "save", argument: "{{variables.next}}" });
  });

  it("never shows what a fill types", () => {
    const summary = browserStepSummary({ action: "fill", locator: { kind: "label", value: "Password" }, value: "hunter2" });
    expect(JSON.stringify(summary)).not.toContain("hunter2");
  });
});
