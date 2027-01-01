import { describe, it, expect, vi } from "vitest";
import {
  createEvent,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement, type ReactElement } from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ReactFlowProvider } from "@xyflow/react";
import { BaseNode } from "./BaseNode";
import { NodeChip } from "./NodeChip";
import { NodeRunStrip } from "./NodeRunStrip";
import useCanvasStore from "../../../stores/CanvasStore";
import type { NodeStatus } from "../../../types/NodeStatus";

/**
 * The node shell's state matrix.
 *
 * These assertions are deliberately semantic — status is read from the
 * container's aria-label, the glow from a `data-node-glow` contract, progress
 * from `role="progressbar"`. Nothing here asserts on a Tailwind class, so a
 * restyle does not break the suite.
 */

function renderNode(ui: ReactElement) {
  return render(createElement(ReactFlowProvider, null, ui));
}

const ALL_STATES: NodeStatus[] = [
  "idle",
  "running",
  "success",
  "error",
  "warning",
  "skipped",
];

const EXPECTED_LABEL: Record<NodeStatus, string> = {
  idle: "Idle",
  running: "Running",
  success: "Success",
  error: "Error",
  warning: "Warning",
  skipped: "Skipped",
};

/** States that carry a glow. Idle and skipped are flat — that is the point. */
const LIT_STATES: NodeStatus[] = ["running", "success", "error", "warning"];

describe("BaseNode state matrix", () => {
  it.each(ALL_STATES)("exposes %s via the container aria-label", (status) => {
    renderNode(
      <BaseNode title="Login" status={status}>
        body
      </BaseNode>,
    );
    expect(
      screen.getByLabelText(`Node status: ${EXPECTED_LABEL[status]}`),
    ).toBeInTheDocument();
  });

  it.each(LIT_STATES)("renders a glow layer for %s", (status) => {
    const { container } = renderNode(
      <BaseNode title="Login" status={status}>
        body
      </BaseNode>,
    );
    expect(container.querySelector("[data-node-glow]")).not.toBeNull();
  });

  it("carries the name on a far layer that assistive tech skips", () => {
    const { container } = renderNode(<BaseNode title="Login">body</BaseNode>);
    const layer = container.querySelector(".aw-node-far");
    expect(layer).toHaveAttribute("aria-hidden", "true");
    expect(layer).toHaveAttribute("title", "Login");
    expect(layer?.querySelector("[data-name]")).toHaveAttribute("data-name", "Login");
  });

  it("renders no glow layer at all when idle", () => {
    const { container } = renderNode(<BaseNode title="Login">body</BaseNode>);
    expect(container.querySelector("[data-node-glow]")).toBeNull();
  });

  it("renders no glow layer when skipped", () => {
    const { container } = renderNode(
      <BaseNode title="Login" status="skipped">
        body
      </BaseNode>,
    );
    expect(container.querySelector("[data-node-glow]")).toBeNull();
  });

  it("renders no status glyph at idle", () => {
    // The absence of a glyph is the idle state; a hollow circle on every node
    // repeated fifteen times and told the reader nothing.
    const { container } = renderNode(<BaseNode title="Login">body</BaseNode>);
    expect(container.querySelector("svg.lucide-circle")).toBeNull();
  });

  it("shows a status glyph once the node is running", () => {
    const { container } = renderNode(
      <BaseNode title="Login" status="running">
        body
      </BaseNode>,
    );
    expect(container.querySelector("svg.lucide-loader-circle")).not.toBeNull();
  });

  it("says skipped rather than showing a success affordance", () => {
    renderNode(<BaseNode title="Login" status="skipped" />);
    expect(screen.getByText("skipped")).toBeInTheDocument();
    expect(screen.queryByLabelText("Node status: Success")).toBeNull();
  });
});

describe("BaseNode invalid", () => {
  it("paints the error border without a glow layer while idle", () => {
    const { container } = renderNode(<BaseNode title="Login" invalid />);

    const slab = screen.getByLabelText("Node status: Idle");
    expect(slab.className).toContain("border-status-error");
    expect(container.querySelector("[data-node-glow]")).toBeNull();
  });

  it("loses to a run state", () => {
    renderNode(<BaseNode title="Login" invalid status="success" />);

    const slab = screen.getByLabelText("Node status: Success");
    expect(slab.className).toContain("--aw-status-success");
    expect(slab.className).not.toContain("border-status-error");
  });
});

describe("BaseNode rest line", () => {
  it("shows the rest line when the node has not run", () => {
    renderNode(
      <BaseNode
        title="Login"
        restLine={{ operation: "POST", argument: "api.shop.dev/auth/login" }}
      />,
    );
    expect(screen.getByText("POST")).toBeInTheDocument();
    expect(screen.getByText("api.shop.dev/auth/login")).toBeInTheDocument();
  });

  it("sets a code-like rest line's first word in mono ink weight 500", () => {
    renderNode(
      <BaseNode
        title="Login"
        restLine={{ operation: "POST", argument: "api.shop.dev/auth/login" }}
      />,
    );
    const operation = screen.getByText("POST").className;
    const argument = screen.getByText("api.shop.dev/auth/login").className;

    expect(operation).toContain("font-mono");
    expect(operation).toContain("font-medium");
    expect(operation).toContain("text-text-primary");
    expect(argument).toContain("font-mono");
    expect(argument).toContain("text-(--aw-node-text-muted)");
  });

  it("sets an operation figure in DM Sans, the same face as the run strip", () => {
    const line = { operation: "200", argument: "OK", figure: true };
    const { unmount } = renderNode(<BaseNode title="Login" restLine={line} />);
    const rest = {
      operation: screen.getByText("200").className,
      argument: screen.getByText("OK").className,
    };
    unmount();

    // Finished with no summary, the strip paints the same line.
    renderNode(<BaseNode title="Login" status="success" restLine={line} />);
    const strip = {
      operation: screen.getByText("200").className,
      argument: screen.getByText("OK").className,
    };

    for (const { operation, argument } of [rest, strip]) {
      expect(operation).toContain("font-sans");
      expect(operation).toContain("font-semibold");
      expect(operation).toContain("tabular-nums");
      expect(operation).not.toContain("font-mono");
      expect(argument).not.toContain("font-mono");
    }
    // The figure is ink in both places; the rest line's remainder stays muted.
    expect(rest.operation).toContain("text-text-primary");
    expect(rest.argument).toContain("text-(--aw-node-text-muted)");
    expect(strip.operation).toContain("text-text-primary");
    expect(strip.argument).toContain("text-text-secondary");
  });

  it("emphasises an argument figure so a verb can lead (waits 1.5s)", () => {
    const line = {
      operation: "waits",
      argument: "1.5s",
      argumentFigure: true,
    };
    const { unmount } = renderNode(<BaseNode title="Delay" restLine={line} />);
    const rest = {
      operation: screen.getByText("waits").className,
      argument: screen.getByText("1.5s").className,
    };
    unmount();

    renderNode(<BaseNode title="Delay" status="success" restLine={line} />);
    const strip = {
      operation: screen.getByText("waits").className,
      argument: screen.getByText("1.5s").className,
    };

    for (const { operation, argument } of [rest, strip]) {
      // The verb stays the node's mono identity word.
      expect(operation).toContain("font-mono");
      expect(operation).toContain("font-medium");
      expect(operation).toContain("text-text-primary");
      // The duration is the figure.
      expect(argument).toContain("font-sans");
      expect(argument).toContain("font-semibold");
      expect(argument).toContain("tabular-nums");
      expect(argument).toContain("text-text-primary");
      expect(argument).not.toContain("font-mono");
    }
  });

  it("sets prose in DM Sans rather than mono", () => {
    renderNode(
      <BaseNode
        title="Merge"
        restLine={{ operation: "Waits for all branches", prose: true }}
      />,
    );

    const prose = screen.getByText("Waits for all branches").className;
    expect(prose).toContain("font-sans");
    expect(prose).toContain("text-text-secondary");
    expect(prose).not.toContain("font-mono");
  });

  it("keeps a code-like rest line in mono", () => {
    renderNode(
      <BaseNode
        title="Login"
        restLine={{ operation: "POST", argument: "api.shop.dev/auth/login" }}
      />,
    );
    expect(screen.getByText("POST").className).toContain("font-mono");
    expect(screen.getByText("api.shop.dev/auth/login").className).toContain(
      "font-mono",
    );
  });

  it("replaces the rest line with the run strip once running", () => {
    renderNode(
      <BaseNode
        title="Login"
        status="running"
        restLine={{ operation: "POST", argument: "api.shop.dev/auth/login" }}
        activityLine={{ operation: "POST", argument: "sending request" }}
      />,
    );
    expect(screen.getByText("sending request")).toBeInTheDocument();
    expect(screen.queryByText("api.shop.dev/auth/login")).toBeNull();
  });

  it("prefers the result summary over the activity line once finished", () => {
    renderNode(
      <BaseNode
        title="Login"
        status="success"
        activityLine={{ operation: "POST", argument: "sending request" }}
        resultSummary={{ operation: "200", argument: "OK" }}
      />,
    );
    expect(screen.getByText("200")).toBeInTheDocument();
    expect(screen.getByText("OK")).toBeInTheDocument();
    expect(screen.queryByText("sending request")).toBeNull();
  });

  it("falls back to the rest line, not the present-tense activity, once finished", () => {
    // A finished node that reports no result must not read "calling
    // OrderService/Watch": the run is over.
    renderNode(
      <BaseNode
        title="Watch orders"
        status="success"
        restLine={{ operation: "calls", argument: "OrderService/Watch" }}
        activityLine={{ operation: "calling", argument: "OrderService/Watch" }}
      />,
    );

    expect(screen.getByText("calls")).toBeInTheDocument();
    expect(screen.queryByText("calling")).toBeNull();
  });
});

describe("BaseNode header", () => {
  it("puts every chip in one cluster right after the title", () => {
    const { container } = renderNode(
      <BaseNode
        title="Watch orders"
        nodeId="node-1"
        typeChip={
          <>
            <NodeChip>gRPC</NodeChip>
            <NodeChip>1.5s</NodeChip>
          </>
        }
      />,
    );

    const title = screen.getByText("Watch orders");
    const cluster = container.querySelector("[data-node-chips]");
    const actions = screen.getByRole("button", { name: "Node actions" });

    expect(cluster).not.toBeNull();
    // The cluster follows the title directly — a wide node's chip no longer
    // floats at the header's right edge, far from the word it qualifies.
    expect(title.nextElementSibling).toBe(cluster);
    expect(cluster?.textContent).toContain("gRPC");
    expect(cluster?.textContent).toContain("1.5s");
    // The status glyph, ⋯ and chevron sit after it, at the right end.
    const afterChips = cluster?.compareDocumentPosition(actions) ?? 0;
    expect(afterChips & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("keeps a readable title minimum and shows a chip whole or not at all", () => {
    const { container } = renderNode(
      <BaseNode title="Check the API" typeChip={<NodeChip>3x</NodeChip>} />,
    );

    const title = screen.getByText("Check the API");
    const titleClasses = title.className.split(" ");
    // The line break reads a 56px title, so chips that fit beside it stay;
    // the title then grows into the rest, up to its own text, and truncates.
    expect(titleClasses).toContain("basis-14");
    expect(titleClasses).toContain("grow");
    expect(titleClasses).toContain("max-w-max");
    expect(titleClasses).toContain("truncate");
    // …and never grows past its text to push the chips to the right edge.
    expect(titleClasses).not.toContain("flex-1");

    // Every chip is an item of the title's row (the cluster is not a box)…
    const cluster = container.querySelector("[data-node-chips]");
    expect(cluster?.className).toBe("contents");
    // …which wraps, one line tall, with a row gap that hides line two: a chip
    // that does not fit whole wraps out of view instead of showing "3…".
    const row = title.parentElement?.className.split(" ") ?? [];
    expect(row).toContain("flex-wrap");
    expect(row).toContain("h-5");
    expect(row).toContain("gap-y-2");
    expect(row).toContain("overflow-hidden");
  });

  it("renders no chip cluster when there are no chips", () => {
    const { container } = renderNode(<BaseNode title="Login" />);
    expect(container.querySelector("[data-node-chips]")).toBeNull();
  });
});

describe("BaseNode affordance hook", () => {
  it("has no data-node-affordance while idle", () => {
    const { container } = renderNode(<BaseNode title="Login">body</BaseNode>);
    expect(container.querySelector("[data-node-affordance]")).toBeNull();
  });

  it("has no data-node-affordance for an idle invalid node", () => {
    const { container } = renderNode(
      <BaseNode title="Login" invalid>
        body
      </BaseNode>,
    );
    // The error border reports the problem; there is still no status glyph.
    expect(container.querySelector("[data-node-affordance]")).toBeNull();
  });

  it.each<NodeStatus>(["running", "success", "error", "warning", "skipped"])(
    "exposes %s on the status glyph for the e2e contract",
    (status) => {
      const { container } = renderNode(
        <BaseNode title="Login" status={status}>
          body
        </BaseNode>,
      );
      expect(
        container
          .querySelector("[data-node-affordance]")
          ?.getAttribute("data-node-affordance"),
      ).toBe(status);
    },
  );
});

describe("BaseNode arrow words", () => {
  it("reads Show settings here and Hide settings here in both title and name", async () => {
    renderNode(<BaseNode title="Login">body</BaseNode>);
    const show = screen.getByRole("button", { name: "Show settings here" });
    expect(show).toHaveAttribute("title", "Show settings here");
    await userEvent.click(show);
    const hide = screen.getByRole("button", { name: "Hide settings here" });
    expect(hide).toHaveAttribute("title", "Hide settings here");
  });
});

describe("BaseNode accessible shell", () => {
  it("renders the title as text", () => {
    renderNode(<BaseNode title="HTTP request">body</BaseNode>);
    expect(screen.getByText("HTTP request")).toBeInTheDocument();
  });

  it("does not render a collapse button without a title", () => {
    renderNode(<BaseNode>body</BaseNode>);
    expect(
      screen.queryByRole("button", { name: /settings here/i }),
    ).toBeNull();
  });
});

describe("BaseNode expanded stacking", () => {
  /**
   * The open body has to clear its neighbours, and ReactFlow's node wrapper is
   * the only element that can move in the stacking order. jsdom computes no
   * layout, so the two halves of that contract are asserted separately: the
   * attribute here, the rule that consumes it below.
   */
  it("marks nothing while collapsed", () => {
    const { container } = renderNode(
      <BaseNode title="Login">{({ isExpanded }) => (isExpanded ? "body" : null)}</BaseNode>,
    );
    expect(container.querySelector("[data-node-expanded]")).toBeNull();
  });

  it("marks the node when the user expands it", async () => {
    const { container } = renderNode(
      <BaseNode title="Login">{({ isExpanded }) => (isExpanded ? "body" : null)}</BaseNode>,
    );

    await userEvent.click(screen.getByRole("button", { name: "Show settings here" }));

    expect(container.querySelector("[data-node-expanded]")).not.toBeNull();
  });

  it("lifts the ReactFlow wrapper of a marked node above the selection band", () => {
    const css = readFileSync(join("src", "index.css"), "utf-8");
    const rule = css.match(
      /\.react-flow__node:has\(\[data-node-expanded="true"\]\)\s*\{[^}]*\}/,
    )?.[0];

    expect(rule, "no rule lifts an expanded node's wrapper").toBeDefined();
    // Inline z-index on the wrapper only yields to !important, and ReactFlow
    // puts a selected node at 1000.
    expect(rule).toContain("!important");
    const zIndex = Number(rule?.match(/z-index:\s*(\d+)/)?.[1]);
    expect(zIndex).toBeGreaterThan(1000);
  });
});

describe("BaseNode Edit in the header", () => {
  it("shows Edit for a selected step with an editor and opens what a double-click opens", async () => {
    const { container } = renderNode(
      <div data-id="node-1">
        <BaseNode title="Login" nodeId="node-1" selected editable>
          body
        </BaseNode>
      </div>,
    );
    const wrapper = container.querySelector('[data-id="node-1"]') as HTMLElement;
    const onDoubleClick = vi.fn();
    wrapper.addEventListener("dblclick", onDoubleClick);

    const edit = screen.getByRole("button", { name: "Edit Login" });
    expect(edit).toHaveTextContent("Edit");
    expect(edit.className).toContain("nodrag");
    await userEvent.click(edit);

    expect(onDoubleClick).toHaveBeenCalledOnce();
  });

  it("shows no Edit on a selected node without an editor", () => {
    renderNode(
      <BaseNode title="Login" nodeId="node-1" selected>
        body
      </BaseNode>,
    );
    expect(screen.queryByRole("button", { name: "Edit Login" })).toBeNull();
  });

  it("shows no Edit on an unselected step", () => {
    renderNode(
      <BaseNode title="Login" nodeId="node-1" editable>
        body
      </BaseNode>,
    );
    expect(screen.queryByRole("button", { name: "Edit Login" })).toBeNull();
  });

  it.each(["Start", "End", "Note", "Frame"])(
    "never shows Edit on a selected %s",
    (title) => {
      renderNode(
        <BaseNode title={title} nodeId="node-1" selected>
          body
        </BaseNode>,
      );
      expect(screen.queryByRole("button", { name: `Edit ${title}` })).toBeNull();
    },
  );
});

describe("BaseNode action menu", () => {
  function renderWithMenu(
    props: { showMenu?: boolean; collapsible?: boolean } = {},
  ) {
    return renderNode(
      <BaseNode title="Login" nodeId="node-1" {...props}>
        body
      </BaseNode>,
    );
  }

  it("opens the store menu on right-click and prevents the browser menu", () => {
    renderWithMenu({ collapsible: false });
    const slab = screen.getByLabelText("Node status: Idle");
    const event = createEvent.contextMenu(slab, {
      clientX: 120,
      clientY: 240,
    });

    fireEvent(slab, event);

    expect(event.defaultPrevented).toBe(true);
    expect(useCanvasStore.getState().nodeMenu).toEqual({
      nodeId: "node-1",
      x: 120,
      y: 240,
      collapsible: false,
    });
  });

  it("keeps the header ⋯ in the tab order while it is hidden at rest", () => {
    renderWithMenu();
    const trigger = screen.getByRole("button", { name: "Node actions" });
    // The reveal and its transition live on the wrapper, so the button keeps
    // its own hover wash transition instead of fighting a second one.
    const reveal = trigger.parentElement as HTMLElement;

    // Hidden by opacity, never display:none/visibility:hidden: a keyboard user
    // can still Tab to it and it reveals itself on focus.
    expect(reveal.className).toContain("opacity-0");
    expect(reveal.className).toContain("group-hover/node:opacity-100");
    expect(reveal.className).toContain("has-[:focus-visible]:opacity-100");
    expect(reveal.className).toContain("transition-opacity");
    expect(reveal.className).toContain("duration-aw-fast");
    expect(reveal.className).toContain("nodrag");
    expect(trigger.className).toContain("transition-[background,box-shadow,color]");
    expect(trigger.className).not.toContain("opacity-0");
    expect(trigger).not.toHaveAttribute("tabindex", "-1");
    expect(trigger).toBeEnabled();
  });

  it("opens the header ⋯ menu from the keyboard", async () => {
    renderWithMenu();
    const trigger = screen.getByRole("button", { name: "Node actions" });

    trigger.focus();
    await userEvent.keyboard("{Enter}");

    expect(useCanvasStore.getState().nodeMenu?.nodeId).toBe("node-1");
  });

  it("shows the header ⋯ when the node is selected", () => {
    renderNode(
      <BaseNode title="Login" nodeId="node-1" selected>
        body
      </BaseNode>,
    );

    expect(
      screen.getByRole("button", { name: "Node actions" }).parentElement
        ?.className,
    ).toContain("opacity-100");
  });

  it("opens at the ⋯ button and closes again on a second click", async () => {    renderWithMenu();
    const trigger = screen.getByRole("button", { name: "Node actions" });
    const rect = {
      left: 40,
      top: 10,
      right: 64,
      bottom: 34,
      width: 24,
      height: 24,
      x: 40,
      y: 10,
      toJSON: () => ({}),
    } as DOMRect;
    vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(rect);

    await userEvent.click(trigger);

    expect(useCanvasStore.getState().nodeMenu).toEqual({
      nodeId: "node-1",
      x: 40,
      y: 38,
      collapsible: true,
    });
    expect(trigger).toHaveAttribute("aria-expanded", "true");

    await userEvent.click(trigger);

    expect(useCanvasStore.getState().nodeMenu).toBeNull();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
  });

  it("closes, not reopens, when the menu's outside-close listener fires first", async () => {
    renderWithMenu();
    const trigger = screen.getByRole("button", { name: "Node actions" });
    await userEvent.click(trigger);
    expect(useCanvasStore.getState().nodeMenu).not.toBeNull();

    // The shared ContextMenu closes on any document mousedown outside itself.
    const closeOnOutsidePress = () => useCanvasStore.getState().closeNodeMenu();
    document.addEventListener("mousedown", closeOnOutsidePress);
    try {
      await userEvent.click(trigger);
    } finally {
      document.removeEventListener("mousedown", closeOnOutsidePress);
    }

    // That listener closes the menu before the click; the click must not
    // read the now-closed menu as a request to reopen it.
    expect(useCanvasStore.getState().nodeMenu).toBeNull();
  });

  it("lets the press reach other document listeners", async () => {
    renderWithMenu();
    const onDocumentPress = vi.fn();
    document.addEventListener("mousedown", onDocumentPress);
    try {
      await userEvent.click(screen.getByRole("button", { name: "Node actions" }));
    } finally {
      document.removeEventListener("mousedown", onDocumentPress);
    }
    expect(onDocumentPress).toHaveBeenCalled();
  });

  it("offers neither trigger when showMenu is false", () => {
    renderWithMenu({ showMenu: false });
    expect(screen.queryByRole("button", { name: "Node actions" })).toBeNull();

    const slab = screen.getByLabelText("Node status: Idle");
    const event = createEvent.contextMenu(slab, {
      clientX: 10,
      clientY: 20,
    });
    fireEvent(slab, event);

    expect(event.defaultPrevented).toBe(false);
    expect(useCanvasStore.getState().nodeMenu).toBeNull();
  });
});

describe("BaseNode socket labels", () => {
  it("opens a socket's label into the node on either side", () => {
    renderNode(
      <BaseNode
        title="Login"
        handleLeft={{ type: "target", label: "in" }}
        handleRight={{ type: "source", label: "out" }}
      />,
    );

    // A right-edge socket's name opens to its left, a left-edge socket's to
    // its right: either way the plate sits inside the slab, never off-canvas.
    expect(screen.getByText("out").className).toContain("right-full");
    expect(screen.getByText("in").className).toContain("left-full");
  });
});

describe("BaseNode store-backed expansion", () => {
  it("reads and writes expansion through the store", async () => {
    renderNode(
      <BaseNode title="Login" nodeId="node-1">
        {({ isExpanded }) => (isExpanded ? "body" : null)}
      </BaseNode>,
    );

    expect(screen.queryByText("body")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Show settings here" }));

    expect(useCanvasStore.getState().expandedNodeIds.has("node-1")).toBe(true);
    expect(screen.getByText("body")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Hide settings here" }));

    expect(useCanvasStore.getState().expandedNodeIds.has("node-1")).toBe(false);
  });

  it("expands two nodes independently", async () => {
    renderNode(
      <>
        <BaseNode title="First" nodeId="first">
          {({ isExpanded }) => (isExpanded ? "first body" : null)}
        </BaseNode>
        <BaseNode title="Second" nodeId="second">
          {({ isExpanded }) => (isExpanded ? "second body" : null)}
        </BaseNode>
      </>,
    );

    const [first] = screen.getAllByRole("button", { name: "Show settings here" });
    await userEvent.click(first!);

    const state = useCanvasStore.getState();
    expect(state.expandedNodeIds.has("first")).toBe(true);
    expect(state.expandedNodeIds.has("second")).toBe(false);
    expect(screen.getByText("first body")).toBeInTheDocument();
    expect(screen.queryByText("second body")).toBeNull();
  });
});

describe("NodeRunStrip", () => {
  it("renders nothing when there is nothing to report", () => {
    const { container } = render(<NodeRunStrip status="idle" />);
    expect(container.firstChild).toBeNull();
  });

  it("holds the metrics row shape with an em dash for a missing value", () => {
    render(
      <NodeRunStrip
        status="success"
        metrics={[
          { label: "status", value: "200 OK" },
          { label: "duration", value: "831ms" },
          { label: "size", value: null },
        ]}
      />,
    );
    const row = screen.getByRole("group", { name: "Node metrics" });
    expect(row).toBeInTheDocument();
    expect(screen.getByLabelText("size: —")).toBeInTheDocument();
    expect(screen.getByLabelText("status: 200 OK")).toBeInTheDocument();
  });

  it("exposes a determinate rail as a progressbar with a value", () => {
    render(<NodeRunStrip status="running" progress={0.5} />);
    const rail = screen.getByRole("progressbar", { name: "Node progress" });
    expect(rail).toHaveAttribute("aria-valuenow", "50");
  });

  it("omits the value on an indeterminate rail", () => {
    render(<NodeRunStrip status="running" progress="indeterminate" />);
    const rail = screen.getByRole("progressbar", { name: "Node progress" });
    expect(rail).not.toHaveAttribute("aria-valuenow");
  });

  it("renders no rail once the node has finished", () => {
    render(
      <NodeRunStrip
        status="success"
        progress={1}
        resultSummary={{ operation: "200", argument: "OK" }}
      />,
    );
    expect(screen.queryByRole("progressbar")).toBeNull();
  });
});

describe("node layer motion is reduced-motion safe", () => {
  /**
   * A source-level guard rather than a runtime one: jsdom cannot evaluate
   * `prefers-reduced-motion`, and the failure this protects against — shipping a
   * looping animation with no reduced-motion escape — is invisible until someone
   * with the setting enabled opens the canvas.
   */

  it.each(["constants/NodeStatusStyles.ts", "components/atoms/flow/NodeRunStrip.tsx"])(
    "pairs every animation in %s with a reduced-motion escape",
    (fileName) => {
      const source = readFileSync(join("src", fileName), "utf-8");
      const animations = source.match(/\banimate-(?!none\b)[a-z-]+/g) ?? [];

      expect(animations.length).toBeGreaterThan(0);

      for (const animation of animations) {
        const index = source.indexOf(animation);
        // The escape must sit in the same class string, which in this codebase
        // means within a short distance of the animation class itself.
        const window = source.slice(index, index + animation.length + 80);
        expect(
          window.includes("motion-reduce:animate-none"),
          `${animation} in ${fileName} has no motion-reduce:animate-none`,
        ).toBe(true);
      }
    },
  );

  it("keeps a prefers-reduced-motion block next to the node keyframes", () => {
    const css = readFileSync(join("src", "styles", "node-motion.css"), "utf-8");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    // The rail and the travelling dot need more than `animation: none` — a
    // clamped animation lands on its final keyframe and reports state that
    // isn't there.
    expect(css).toContain("aw-node-rail__fill--indeterminate");
    expect(css).toContain("aw-edge-flow-dot");
  });
});
