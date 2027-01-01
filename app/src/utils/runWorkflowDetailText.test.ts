import { describe, expect, it } from "vitest";
import type { RunWorkflowEditMarker } from "@shared/types/RunWorkflowEditMarker";
import type { RunWorkflowStep } from "@shared/types/RunWorkflowStep";
import { formatRunClock } from "./runOverviewText";
import { editMarkerText, editSourceLabel, handoffPrompt, isSlowStep, stepText } from "./runWorkflowDetailText";

const AT = "2026-12-16T09:30:00.000Z";

function marker(overrides: Partial<RunWorkflowEditMarker> = {}): RunWorkflowEditMarker {
  return { beforeRunId: "a", afterRunId: "b", beforeRev: 1, afterRev: 2, source: "canvas", at: AT, approximate: false, ...overrides };
}

function step(overrides: Partial<RunWorkflowStep> = {}): RunWorkflowStep {
  return { nodeId: "n", status: "passed", durationMs: 100, order: 0, usualMs: 100, ...overrides };
}

describe("editSourceLabel", () => {
  it("names who wrote a revision", () => {
    expect(editSourceLabel("canvas")).toBe("You");
    expect(editSourceLabel("home")).toBe("You");
    expect(editSourceLabel("agent:claude-code")).toBe("claude-code");
    expect(editSourceLabel("import")).toBe("An import");
    expect(editSourceLabel(null)).toBeNull();
  });
});

describe("editMarkerText", () => {
  it("says who and when for an exact marker", () => {
    expect(editMarkerText(marker())).toBe(`Edited by You at ${formatRunClock(AT)}`);
  });

  it("claims only the time, or nothing, when the marker is approximate", () => {
    expect(editMarkerText(marker({ approximate: true }))).toBe(`Workflow edited around ${formatRunClock(AT)}`);
    expect(editMarkerText(marker({ approximate: true, source: null, at: null }))).toBe("Workflow edited between these runs");
  });
});

describe("isSlowStep", () => {
  it("needs both 1.3x and 50ms over the usual time, on a pass", () => {
    expect(isSlowStep(step({ durationMs: 200, usualMs: 100 }))).toBe(true);
    expect(isSlowStep(step({ durationMs: 140, usualMs: 100 }))).toBe(false);
    expect(isSlowStep(step({ durationMs: 30, usualMs: 10 }))).toBe(false);
    expect(isSlowStep(step({ durationMs: 200, usualMs: null }))).toBe(false);
    expect(isSlowStep(step({ status: "failed", durationMs: 900, usualMs: 100 }))).toBe(false);
  });
});

describe("stepText", () => {
  it("names the step, its time and its usual time", () => {
    expect(stepText(step({ durationMs: 340, usualMs: 120 }), "Log in")).toBe("Log in · 340ms · usually 120ms");
    expect(stepText(step({ status: "failed", durationMs: 1480 }), "POST /orders")).toBe("POST /orders · failed after 1.48s");
  });
});

describe("handoffPrompt", () => {
  it("names the run, where it failed and where to start", () => {
    const text = handoffPrompt("Create order", "run-7", AT, "staging", "POST /orders → 500");
    expect(text).toContain('"Create order" failed its run run-7');
    expect(text).toContain("on staging: POST /orders → 500");
    expect(text).toContain("workflows_debugContext");
    expect(handoffPrompt("A", "r", AT, null, null)).not.toContain(" on ");
  });
});
