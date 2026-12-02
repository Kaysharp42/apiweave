import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { ReactFlowProvider } from "@xyflow/react";
import SseNode from "./SseNode";
import type { SseNodeProps } from "../../types";

function mount(data: SseNodeProps["data"]) {
  return render(
    <ReactFlowProvider>
      <SseNode id="sse_1" data={data} />
    </ReactFlowProvider>,
  );
}

describe("SseNode", () => {
  it("reports a failed stream with the runner's reason instead of the idle line", () => {
    const { container } = mount({
      config: { url: "https://api.test/events", maxEvents: 3 },
      executionStatus: "error",
      executionResult: { error: "stream closed" },
    });

    // The runner (and the harness mock) put the cause in `executionResult.error`.
    expect(screen.getByText("failed")).toBeTruthy();
    expect(screen.getByText("stream closed")).toBeTruthy();
    expect(container.textContent).not.toContain("collect");
  });

  it("prefers the reason over the count when a stream fails after receiving events", () => {
    // The runner's incomplete-stream failure carries both the partial body and
    // an `error`; the error already names the count it reached.
    mount({
      config: { url: "https://api.test/events", maxEvents: 5 },
      executionStatus: "error",
      executionResult: {
        body: { eventCount: 2 },
        duration: 900,
        error: "SSE stream ended after 2/5 captured matching event(s)",
      },
    });

    expect(screen.getByText("failed")).toBeTruthy();
    expect(
      screen.getByText("SSE stream ended after 2/5 captured matching event(s)"),
    ).toBeTruthy();
    expect(screen.queryByText("2 events")).toBeNull();
  });

  it("leads with the event count and does not repeat it in the metrics", () => {
    mount({
      config: { url: "https://api.test/events", maxEvents: 3 },
      executionStatus: "success",
      executionResult: { body: { eventCount: 3 }, duration: 1800 },
    });

    expect(screen.getByText("3 events")).toBeTruthy();
    const metrics = screen.getByRole("group", { name: "Node metrics" });
    expect(metrics.textContent).toBe("1.8s");
  });

  it("renders no metrics row when the run recorded no duration", () => {
    mount({
      config: { url: "https://api.test/events", maxEvents: 3 },
      executionStatus: "success",
      executionResult: { body: { eventCount: 3 } },
    });
    expect(screen.queryByRole("group", { name: "Node metrics" })).toBeNull();
  });

  it("shows no duration for a stream that failed before opening", () => {
    mount({
      config: { url: "https://api.test/events", maxEvents: 3 },
      executionStatus: "error",
      executionResult: { error: "connection refused", duration: 0 },
    });
    expect(screen.getByText("failed")).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Node metrics" })).toBeNull();
  });

  it("keeps a real 0ms duration on a successful stream", () => {
    mount({
      config: { url: "https://api.test/events", maxEvents: 3 },
      executionStatus: "success",
      executionResult: { body: { eventCount: 3 }, duration: 0 },
    });
    const metrics = screen.getByRole("group", { name: "Node metrics" });
    expect(metrics.textContent).toBe("0ms");
  });
});
