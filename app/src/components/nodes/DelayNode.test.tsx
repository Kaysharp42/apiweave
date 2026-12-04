import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { ReactFlowProvider } from "@xyflow/react";
import DelayNode from "./DelayNode";
import useCanvasStore from "../../stores/CanvasStore";
import type { DelayNodeData } from "../../types";

const patch = vi.fn();
vi.mock("../../hooks/useNodeConfigPatch", () => ({
  useNodeConfigPatch: () => patch,
}));

function mount(data: DelayNodeData) {
  return render(
    <ReactFlowProvider>
      <DelayNode id="delay-1" data={data} />
    </ReactFlowProvider>,
  );
}

/** The figure's span, not the duration chip (which repeats the same text). */
function figureFor(text: string): HTMLElement {
  const figure = screen
    .getAllByText(text)
    .find((element) => element.className.includes("font-semibold"));
  expect(figure, `no figure span for ${text}`).toBeDefined();
  return figure as HTMLElement;
}

describe("DelayNode", () => {
  beforeEach(() => {
    patch.mockReset();
    useCanvasStore.setState({ expandedNodeIds: new Set<string>() });
  });

  it("reads 'waits 1.5s' at rest, with the duration as the figure", () => {
    mount({ config: { duration: 1500 } });

    const verb = screen.getByText("waits").className;
    expect(verb).toContain("font-mono");
    expect(verb).toContain("font-medium");
    expect(verb).toContain("text-text-primary");

    const figure = figureFor("1.5s");
    expect(figure.className).toContain("font-sans");
    expect(figure.className).toContain("font-semibold");
    expect(figure.className).toContain("tabular-nums");
    expect(figure.className).not.toContain("font-mono");
  });

  it("reads 'waiting 1.5s' while running", () => {
    mount({ config: { duration: 1500 }, executionStatus: "running" });

    expect(screen.getByText("waiting")).toBeInTheDocument();
    expect(figureFor("1.5s").className).toContain("font-semibold");
    expect(screen.queryByText("waits")).toBeNull();
  });

  it("reads 'waited 1.5s' once finished", () => {
    mount({ config: { duration: 1500 }, executionStatus: "success" });

    expect(screen.getByText("waited")).toBeInTheDocument();
    expect(figureFor("1.5s").className).toContain("font-semibold");
  });

  it("keeps the duration in a neutral header chip", () => {
    const { container } = mount({ config: { duration: 1500 } });
    const cluster = container.querySelector("[data-node-chips]");

    expect(cluster?.textContent).toContain("1.5s");
    // A duration is not an outcome: the chip stays neutral (sans, no status ink).
    const chip = cluster?.querySelector("span");
    expect(chip?.className).toContain("font-sans");
    expect(chip?.className).not.toContain("text-status-");
  });
});
