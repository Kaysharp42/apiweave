// @vitest-environment jsdom
import "../../../__tests__/setup";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RunOverviewMark } from "@shared/types/RunOverviewMark";
import { RunChart } from "../RunChart";

afterEach(cleanup);

function mark(runId: string, at: string): RunOverviewMark {
  return {
    runId,
    projectRunId: null,
    status: "completed",
    trigger: "manual",
    at,
    durationMs: 1200,
    environmentId: null,
    startedBy: { kind: "user" },
    failureMessage: null,
    workflowRev: 1,
    iterationCount: 1,
  };
}

const props = {
  slots: 2,
  label: "Create order",
  usualMs: null,
  editMarkers: [],
  describe: (m: RunOverviewMark) => `Run ${m.runId ?? ""}`,
  onOpen: vi.fn(),
};

describe("RunChart", () => {
  it("keeps focus on the run it was on, and chooses it, when a newer run arrives", () => {
    const onSelect = vi.fn();
    const a = mark("run-a", "2026-12-01T10:00:00.000Z");
    const b = mark("run-b", "2026-12-01T11:00:00.000Z");
    const { rerender } = render(<RunChart {...props} marks={[a, b]} selectedRunId="run-b" onSelect={onSelect} />);

    screen.getByRole("button", { name: "Run run-b" }).focus();
    expect(onSelect).toHaveBeenLastCalledWith(b);

    // run-b moves from the second column to the first.
    rerender(<RunChart {...props} marks={[a, b, mark("run-c", "2026-12-01T12:00:00.000Z")]} selectedRunId="run-b" onSelect={onSelect} />);
    expect(screen.getByRole("button", { name: "Run run-b" })).toHaveFocus();
    expect(screen.getByRole("button", { name: "Run run-b" })).toHaveAttribute("tabindex", "0");
  });
});
