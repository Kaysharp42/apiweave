import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { ReactFlowProvider } from "@xyflow/react";
import WebsocketNode from "./WebsocketNode";
import type { WebsocketNodeProps } from "../../types";

function mount(data: WebsocketNodeProps["data"]) {
  return render(
    <ReactFlowProvider>
      <WebsocketNode id="ws_1" data={data} />
    </ReactFlowProvider>,
  );
}

describe("WebsocketNode", () => {
  it("reports a failed socket with the runner's reason instead of the idle line", () => {
    const { container } = mount({
      config: { url: "wss://api.test/feed", maxMessages: 5 },
      executionStatus: "error",
      executionResult: { error: "socket closed" },
    });

    expect(screen.getByText("failed")).toBeTruthy();
    expect(screen.getByText("socket closed")).toBeTruthy();
    expect(container.textContent).not.toContain("collect");
  });

  it("leads with the message count and does not repeat it in the metrics", () => {
    mount({
      config: { url: "wss://api.test/feed", maxMessages: 5 },
      executionStatus: "success",
      executionResult: { body: { messageCount: 5 }, duration: 2400 },
    });

    expect(screen.getByText("5 messages")).toBeTruthy();
    const metrics = screen.getByRole("group", { name: "Node metrics" });
    expect(metrics.textContent).toBe("2.4s");
  });

  it("shows no duration for a socket that failed before opening", () => {
    mount({
      config: { url: "wss://api.test/feed", maxMessages: 5 },
      executionStatus: "error",
      executionResult: { error: "connection refused", duration: 0 },
    });
    expect(screen.getByText("failed")).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Node metrics" })).toBeNull();
  });

  it("keeps a real 0ms duration on a successful socket", () => {
    mount({
      config: { url: "wss://api.test/feed", maxMessages: 5 },
      executionStatus: "success",
      executionResult: { body: { messageCount: 5 }, duration: 0 },
    });
    const metrics = screen.getByRole("group", { name: "Node metrics" });
    expect(metrics.textContent).toBe("0ms");
  });
});
