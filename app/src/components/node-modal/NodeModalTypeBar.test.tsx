import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NodeModal } from "../NodeModal";
import { apiweave } from "../../utils/apiweaveClient";
import type { NodeModalNode } from "../../types/NodeModalNode";
import type { NodeModalNodeType } from "../../types/NodeModalNodeType";
import type { NodeModalMergeStrategy } from "../../types/NodeModalMergeStrategy";
import { nodeKindName } from "../../constants/NodeKinds";
import { MERGE_STRATEGY_NAMES } from "../../constants/MergeStrategyNames";

const WorkflowContext = (await import("../../contexts/WorkflowContext"))
  .default;

function renderNode(
  type: NodeModalNodeType,
  config: Record<string, unknown> = {},
  label = "Untitled node",
  onSave: () => void = vi.fn(),
) {
  const node: NodeModalNode = {
    id: `${type}-1`,
    type,
    position: { x: 0, y: 0 },
    data: { label, config },
  };
  render(
    <WorkflowContext.Provider value={{ workflowId: "wf-1" } as never}>
      <NodeModal
        open
        node={node}
        onClose={vi.fn()}
        onSave={onSave}
        onSaveWorkflow={vi.fn()}
        steps={{ previous: [], next: [], arrivedBy: null, onStep: vi.fn() }}
        workspaceId="ws-1"
        currentWorkflowId="wf-1"
        getNodeOutput={() => undefined}
      />
    </WorkflowContext.Provider>,
  );
  return screen.getByRole("dialog");
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the node editor names the kind once", () => {
  it("shows an Assertion's rule count and never says 'Type:'", () => {
    const dialog = renderNode(
      "assertion",
      {
        assertions: [
          {
            source: "prev",
            path: "response.statusCode",
            operator: "equals",
            expectedValue: "200",
          },
          {
            source: "prev",
            path: "response.body.id",
            operator: "exists",
            expectedValue: "",
          },
        ],
      },
      "Check total",
    );

    expect(within(dialog).queryByText(/Type:/)).toBeNull();
    // The kind is named by the title badge alone.
    expect(
      within(dialog).getAllByText("Assertion", { exact: true }),
    ).toHaveLength(1);
    expect(within(dialog).getByText("2 rules")).toBeInTheDocument();
    // The node's name is in the name field, not repeated in the bar.
    expect(within(dialog).queryByText("Check total")).toBeNull();
    expect(within(dialog).getByLabelText("Node name")).toHaveValue(
      "Check total",
    );
  });

  it("shows a Merge's strategy by the same name the Strategy tab uses", () => {
    const dialog = renderNode("merge", { mergeStrategy: "all" }, "Join");

    expect(within(dialog).queryByText(/Strategy:/)).toBeNull();
    const bar = dialog.querySelector("[data-node-modal-request-bar]");
    expect(bar).not.toBeNull();
    expect(within(bar as HTMLElement).getByText("Wait for all")).toBeVisible();

    const strategy = within(dialog).getByRole("group", { name: "Strategy" });
    expect(
      within(strategy).getByRole("button", { name: "Wait for all" }),
    ).toHaveAttribute("aria-pressed", "true");
  });
});

function requestBar(dialog: HTMLElement): HTMLElement {
  const bar = dialog.querySelector<HTMLElement>("[data-node-modal-request-bar]");
  if (!bar) throw new Error("no request-bar row");
  return bar;
}

describe("every kind is named once, by the title badge", () => {
  it.each([
    "http-request",
    "sse",
    "websocket",
    "grpc",
    "browser",
    "assertion",
    "delay",
    "merge",
    "workflow",
  ] as const)("%s", (type) => {
    const dialog = renderNode(type, {}, "Step");

    expect(within(dialog).queryByText(/Type:/)).toBeNull();
    expect(
      within(dialog).getAllByText(nodeKindName(type), { exact: true }),
    ).toHaveLength(1);
  });
});

describe("the kind facts", () => {
  it.each([
    [0, "0 rules"],
    [1, "1 rule"],
  ])("counts %i assertion rule(s) as '%s'", (count, text) => {
    const assertions = Array.from({ length: count }, () => ({
      source: "prev",
      path: "response.statusCode",
      operator: "equals",
      expectedValue: "200",
    }));
    const dialog = renderNode("assertion", { assertions });

    expect(within(requestBar(dialog)).getByText(text)).toBeInTheDocument();
  });

  it.each([
    [500, "~500ms"],
    [1500, "~1.5s"],
    [2000, "~2s"],
  ])("shows a %ims delay as '%s'", (duration, text) => {
    const dialog = renderNode("delay", { duration });

    expect(within(requestBar(dialog)).getByText(text)).toBeInTheDocument();
  });

  it.each(Object.keys(MERGE_STRATEGY_NAMES) as NodeModalMergeStrategy[])(
    "names the %s merge strategy as its option does",
    (mergeStrategy) => {
      const dialog = renderNode("merge", { mergeStrategy });

      expect(
        within(requestBar(dialog)).getByText(
          MERGE_STRATEGY_NAMES[mergeStrategy],
        ),
      ).toBeInTheDocument();
    },
  );

  it("names a merge with no stored strategy 'Wait for all'", () => {
    const dialog = renderNode("merge");

    expect(
      within(requestBar(dialog)).getByText("Wait for all"),
    ).toBeInTheDocument();
  });

  it.each([
    [{ targetWorkflowId: "wf-2", targetWorkflowName: "Login" }, "Login"],
    [{ targetWorkflowId: null, targetWorkflowName: null }, "No target"],
  ])("shows a Call workflow target %o as '%s'", (config, text) => {
    const dialog = renderNode("workflow", config);

    expect(within(requestBar(dialog)).getByText(text)).toBeInTheDocument();
  });
});

describe("the type bar follows the draft as it is edited", () => {
  function assertionRule() {
    return {
      source: "prev",
      path: "response.statusCode",
      operator: "equals",
      expectedValue: "200",
    };
  }

  it("repaints the merge strategy before saving", () => {
    const onSave = vi.fn();
    const dialog = renderNode("merge", { mergeStrategy: "all" }, "Join", onSave);
    const bar = requestBar(dialog);

    expect(within(bar).getByText("Wait for all")).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Wait for any" }));

    expect(within(bar).getByText("Wait for any")).toBeInTheDocument();
    expect(within(bar).queryByText("Wait for all")).toBeNull();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("repaints the assertion count as rules are added and removed", () => {
    const onSave = vi.fn();
    const dialog = renderNode(
      "assertion",
      { assertions: [assertionRule()] },
      "Check",
      onSave,
    );
    const bar = requestBar(dialog);

    expect(within(bar).getByText("1 rule")).toBeInTheDocument();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Add assertion" }),
    );
    expect(within(bar).getByText("2 rules")).toBeInTheDocument();

    fireEvent.click(
      within(dialog).getAllByRole("button", { name: "Remove" })[0] as HTMLElement,
    );
    expect(within(bar).getByText("1 rule")).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("repaints the delay before saving", () => {
    const onSave = vi.fn();
    const dialog = renderNode("delay", { duration: 500 }, "Pause", onSave);
    const bar = requestBar(dialog);

    expect(within(bar).getByText("~500ms")).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText("Delay (ms)"), {
      target: { value: "3000" },
    });

    expect(within(bar).getByText("~3s")).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("shows the next node's own strategy after a step, not the edited one", () => {
    const editor = (node: NodeModalNode) => (
      <WorkflowContext.Provider value={{ workflowId: "wf-1" } as never}>
        <NodeModal
          open
          node={node}
          onClose={vi.fn()}
          onSave={vi.fn()}
          onSaveWorkflow={vi.fn()}
          steps={{ previous: [], next: [], arrivedBy: null, onStep: vi.fn() }}
          workspaceId="ws-1"
          currentWorkflowId="wf-1"
          getNodeOutput={() => undefined}
        />
      </WorkflowContext.Provider>
    );
    const mergeNode = (id: string, mergeStrategy: NodeModalMergeStrategy) => ({
      id,
      type: "merge" as const,
      position: { x: 0, y: 0 },
      data: { label: id, config: { mergeStrategy } },
    });
    const { rerender } = render(editor(mergeNode("merge-a", "all")));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Wait for any" }));

    rerender(editor(mergeNode("merge-b", "first")));

    const bar = requestBar(screen.getByRole("dialog"));
    expect(within(bar).getByText("First completes")).toBeInTheDocument();
    expect(within(bar).queryByText("Wait for any")).toBeNull();
  });

  it("repaints the Call workflow target when another is picked", async () => {
    vi.spyOn(apiweave.workflows, "list").mockResolvedValue({
      items: [
        { workflowId: "wf-2", name: "Login" },
        { workflowId: "wf-3", name: "Checkout" },
      ],
      total: 2,
    } as unknown as Awaited<ReturnType<typeof apiweave.workflows.list>>);
    const onSave = vi.fn();
    const dialog = renderNode(
      "workflow",
      { targetWorkflowId: "wf-2", targetWorkflowName: "Login" },
      "Call",
      onSave,
    );
    const bar = requestBar(dialog);
    const picker = within(dialog).getByRole("combobox", { name: "Workflow" });
    await waitFor(() => expect(picker).not.toBeDisabled());

    expect(within(bar).getByText("Login")).toBeInTheDocument();

    fireEvent.change(picker, { target: { value: "wf-3" } });

    expect(within(bar).getByText("Checkout")).toBeInTheDocument();
    expect(within(bar).queryByText("Login")).toBeNull();
    expect(onSave).not.toHaveBeenCalled();
  });
});

describe("a Call workflow target's badge names what the canvas card names", () => {
  it("resolves a target with no stored name instead of showing its id", async () => {
    vi.spyOn(apiweave.workflows, "get").mockResolvedValue({
      workflowId: "wf-2",
      name: "Login",
    } as Awaited<ReturnType<typeof apiweave.workflows.get>>);

    const dialog = renderNode("workflow", {
      targetWorkflowId: "wf-2",
      targetWorkflowName: null,
    });

    expect(
      await within(requestBar(dialog)).findByText("Login"),
    ).toBeInTheDocument();
    expect(within(requestBar(dialog)).queryByText("wf-2")).toBeNull();
  });

  it("says a deleted target is unavailable, as the canvas card does", async () => {
    vi.spyOn(apiweave.workflows, "get").mockRejectedValue(
      new Error("not found"),
    );

    const dialog = renderNode("workflow", {
      targetWorkflowId: "wf-gone",
      targetWorkflowName: null,
    });

    expect(
      await within(requestBar(dialog)).findByText(
        "target workflow unavailable",
      ),
    ).toBeInTheDocument();
  });
});

describe("kinds with no header fact get no request-bar row", () => {
  it.each(["sse", "websocket", "grpc", "browser"] as const)(
    "%s renders no request-bar row",
    (type) => {
      const dialog = renderNode(type);

      expect(
        dialog.querySelector("[data-node-modal-request-bar]"),
      ).toBeNull();
      expect(within(dialog).queryByText(/Type:/)).toBeNull();
      // The tabs sit directly under the title bar.
      expect(within(dialog).getByRole("tablist")).toBeVisible();
    },
  );
});

describe("HTTP keeps its request bar", () => {
  it("shows the method select and the request URL", () => {
    const dialog = renderNode("http-request", {
      method: "GET",
      url: "https://api.example.com/users",
    });

    expect(
      dialog.querySelector("[data-node-modal-request-bar]"),
    ).not.toBeNull();
    expect(
      within(dialog).getByRole("button", { name: "GET" }),
    ).toBeVisible();
    expect(within(dialog).getByLabelText("Request URL")).toHaveValue(
      "https://api.example.com/users",
    );
  });
});
