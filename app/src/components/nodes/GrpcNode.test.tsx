import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { ReactFlowProvider } from "@xyflow/react";
import GrpcNode from "./GrpcNode";
import type { GrpcNodeProps } from "../../types";

const { updateNodeInternals } = vi.hoisted(() => ({ updateNodeInternals: vi.fn() }));

vi.mock("@xyflow/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@xyflow/react")>();
  return { ...actual, useUpdateNodeInternals: () => updateNodeInternals };
});

type GrpcConfig = NonNullable<GrpcNodeProps["data"]["config"]>;

function node(config: GrpcConfig) {
  return (
    <ReactFlowProvider>
      <GrpcNode id="grpc_1" data={{ config }} />
    </ReactFlowProvider>
  );
}

/** The ids ReactFlow gives the node's right-hand (source) sockets. */
function sourceHandles(container: HTMLElement): Array<string | null> {
  return [...container.querySelectorAll(".react-flow__handle-right")].map((handle) => handle.getAttribute("data-handleid"));
}

const unary: GrpcConfig = { target: "localhost:50051", service: "a.B", method: "Get" };
const streaming: GrpcConfig = { callType: "server-streaming", target: "localhost:50051", service: "a.B", method: "Watch" };

describe("GrpcNode", () => {
  it("has one unnamed output for a unary call", () => {
    const { container } = render(node(unary));
    expect(sourceHandles(container)).toEqual([null]);
  });

  it("has the ready and complete outputs for a server-streaming call", () => {
    const { container, getByText } = render(node(streaming));
    expect(sourceHandles(container)).toEqual(["ready", "complete"]);
    expect(getByText("ready")).toBeTruthy();
    expect(getByText("complete")).toBeTruthy();
  });

  it("has ReactFlow re-measure its sockets when the call type changes, so rewired edges are drawn", () => {
    const { rerender, container } = render(node(unary));
    updateNodeInternals.mockClear();
    rerender(node({ ...unary, method: "GetMore" }));
    expect(updateNodeInternals).not.toHaveBeenCalled();
    rerender(node(streaming));
    expect(sourceHandles(container)).toEqual(["ready", "complete"]);
    expect(updateNodeInternals).toHaveBeenCalledWith("grpc_1");
  });

  it("reports a failed streaming call with the runner's reason", () => {
    render(
      <ReactFlowProvider>
        <GrpcNode
          id="grpc_1"
          data={{
            config: streaming,
            executionStatus: "error",
            executionResult: { error: "stream closed" },
          }}
        />
      </ReactFlowProvider>,
    );
    expect(screen.getByText("failed")).toBeTruthy();
    expect(screen.getByText("stream closed")).toBeTruthy();
    // No duration recorded, so no metrics row — not "expects OK · —".
    expect(screen.queryByRole("group", { name: "Node metrics" })).toBeNull();
  });

  it("says the status once, in the result line, and keeps only the duration as a metric", () => {
    render(
      <ReactFlowProvider>
        <GrpcNode
          id="grpc_1"
          data={{
            config: { ...streaming, expectedStatus: "OK" },
            executionStatus: "success",
            executionResult: { response: { status: "OK" }, duration: 420 },
          }}
        />
      </ReactFlowProvider>,
    );
    expect(screen.getByText("returned")).toBeTruthy();
    const metrics = screen.getByRole("group", { name: "Node metrics" });
    expect(metrics.textContent).toBe("420ms");
  });

  it("shows no duration for a handshake that failed before connecting", () => {
    render(
      <ReactFlowProvider>
        <GrpcNode
          id="grpc_1"
          data={{
            config: unary,
            executionStatus: "error",
            executionResult: { error: "connection refused", duration: 0 },
          }}
        />
      </ReactFlowProvider>,
    );
    expect(screen.getByText("failed")).toBeTruthy();
    // The runner records 0 for a call that never started; "0ms" would read as
    // a measurement of nothing.
    expect(screen.queryByRole("group", { name: "Node metrics" })).toBeNull();
  });

  it("keeps a real 0ms duration on a successful call", () => {
    render(
      <ReactFlowProvider>
        <GrpcNode
          id="grpc_1"
          data={{
            config: unary,
            executionStatus: "success",
            executionResult: { response: { status: "OK" }, duration: 0 },
          }}
        />
      </ReactFlowProvider>,
    );
    const metrics = screen.getByRole("group", { name: "Node metrics" });
    expect(metrics.textContent).toBe("0ms");
  });
});
