import { useState } from "react";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";
import { BrowserConfigPanel } from "./BrowserConfigPanel";
import { NodeModal } from "../NodeModal";
import { BrowserStepRepairContext } from "../../contexts/BrowserStepRepairContext";
import useCanvasHistory from "../../hooks/useCanvasHistory";
import type { BrowserLocator } from "@shared/types/BrowserLocator";
import { BrowserNodeDataSchema } from "@shared/zod-schemas/BrowserNodeDataSchema";
import type { BrowserStepRepair } from "../../types/BrowserStepRepair";
import type { CanvasNode } from "../../types/CanvasNode";
import type { NodeModalNode } from "../../types/NodeModalNode";
import WorkflowContext from "../../contexts/WorkflowContext";

const SAVE_BUTTON: BrowserLocator = { kind: "role", role: "button", name: "Save" };

function repair(overrides: Partial<BrowserStepRepair> = {}): BrowserStepRepair {
  return {
    canRepick: true,
    canRerecord: true,
    repick: vi.fn(),
    rerecord: vi.fn(),
    deleteNode: vi.fn(),
    ...overrides,
  };
}

function renderPanel(
  initialConfig: Record<string, unknown>,
  options: { repair?: BrowserStepRepair | null; activeTab?: "step" | "settings" } = {},
) {
  const workingDataRef = { current: {} as Record<string, unknown> };
  render(
    <BrowserStepRepairContext.Provider value={options.repair ?? null}>
      <BrowserConfigPanel
        initialConfig={initialConfig}
        workingDataRef={workingDataRef}
        activeTab={options.activeTab ?? "step"}
      />
    </BrowserStepRepairContext.Provider>,
  );
  return workingDataRef;
}

describe("BrowserConfigPanel", () => {
  test("names the step's toggles by their row titles", () => {
    const workingDataRef = { current: {} as Record<string, unknown> };

    render(
      <BrowserConfigPanel
        initialConfig={{ action: "click", locator: SAVE_BUTTON }}
        workingDataRef={workingDataRef}
        activeTab="step"
      />,
    );

    expect(
      screen.getByRole("switch", { name: "Double-click" }),
    ).not.toBeChecked();
    expect(
      screen.getByRole("switch", { name: "Right-click" }),
    ).not.toBeChecked();
  });

  test("turns Scroll to it first on at the middle and off again", async () => {
    const user = userEvent.setup();
    const workingDataRef = renderPanel({ action: "click", locator: SAVE_BUTTON });

    expect(
      screen.getByRole("switch", { name: "Scroll to it first" }),
    ).not.toBeChecked();
    await user.click(screen.getByRole("switch", { name: "Scroll to it first" }));
    expect(workingDataRef.current.config).toEqual({
      action: "click",
      locator: SAVE_BUTTON,
      scrollTo: 0.5,
    });
    await user.click(screen.getByRole("switch", { name: "Scroll to it first" }));
    expect(workingDataRef.current.config).toEqual({
      action: "click",
      locator: SAVE_BUTTON,
    });
  });

  test("hides Scroll to it first on a Check it is visible step", () => {
    renderPanel({ action: "expect-visible", locator: SAVE_BUTTON });

    expect(
      screen.queryByRole("switch", { name: "Scroll to it first" }),
    ).not.toBeInTheDocument();
  });

  test("names the failure switch by its row title", () => {
    const workingDataRef = { current: {} as Record<string, unknown> };

    render(
      <BrowserConfigPanel
        initialConfig={{ action: "navigate", url: "{{env.BASE_URL}}" }}
        workingDataRef={workingDataRef}
        activeTab="settings"
      />,
    );

    expect(
      screen.getByRole("switch", { name: "Continue the run if this step fails" }),
    ).not.toBeChecked();
  });

  test("switching a click to a fill keeps the locator and stores the typed value", async () => {
    const user = userEvent.setup();
    const workingDataRef = { current: {} as Record<string, unknown> };

    render(
      <BrowserConfigPanel
        initialConfig={{ action: "click", locator: SAVE_BUTTON }}
        workingDataRef={workingDataRef}
        activeTab="step"
      />,
    );

    // The first combobox is "What this step does"; the click's dialog picker
    // and the locator's own pickers come after it.
    await user.selectOptions(screen.getAllByRole("combobox")[0]!, "fill");

    // The element the click found is still the element the fill types into.
    expect(screen.getByText("page.getByRole('button', { name: 'Save' })")).toBeTruthy();

    await user.type(screen.getByPlaceholderText("{{env.TEST_EMAIL}}"), "jane@example.com");

    expect(workingDataRef.current.config).toEqual({
      action: "fill",
      locator: SAVE_BUTTON,
      value: "jane@example.com",
    });
  });

  test("keeps an ordinary click's target editable", () => {
    const workingDataRef = { current: {} as Record<string, unknown> };

    render(
      <BrowserConfigPanel
        initialConfig={{ action: "click", locator: SAVE_BUTTON }}
        workingDataRef={workingDataRef}
        activeTab="step"
      />,
    );

    expect(screen.getByDisplayValue("Save")).not.toHaveAttribute("readonly");
    expect(screen.queryByText(/Re-record from here/i)).toBeNull();
  });

  test("locks a positioned click's target, guides re-recording and preserves position", async () => {
    const user = userEvent.setup();
    const workingDataRef = { current: {} as Record<string, unknown> };
    const position = { status: "measured" as const, x: 20, y: 50, width: 300, height: 150 };

    render(
      <BrowserConfigPanel
        initialConfig={{ action: "click", locator: SAVE_BUTTON, position }}
        workingDataRef={workingDataRef}
        activeTab="step"
      />,
    );

    expect(screen.queryByDisplayValue("Save")).toBeNull();
    expect(screen.getByText("page.getByRole('button', { name: 'Save' })")).toBeTruthy();
    const guidance = screen.getByRole("note");
    expect(guidance).toHaveTextContent("offset 20, 50");
    expect(guidance).toHaveTextContent("300 × 150 px padding box");
    expect(guidance).toHaveTextContent(/Re-record from here/i);

    await user.click(screen.getByRole("switch", { name: "Double-click" }));

    expect(workingDataRef.current.config).toEqual({
      action: "click",
      locator: SAVE_BUTTON,
      clickCount: 2,
      position,
    });
  });

  describe("needs review", () => {
    test("shows the reason read-only in plain words and offers the repairs", () => {
      const actions = repair();
      renderPanel(
        { action: "needs-review", reason: "upload", locator: SAVE_BUTTON },
        { repair: actions },
      );

      expect(screen.getByText("This step selected a file to upload, which cannot be replayed yet.")).toBeInTheDocument();
      expect(screen.getByText("page.getByRole('button', { name: 'Save' })")).toBeInTheDocument();
      expect(screen.getByRole("combobox", { name: "Replace with step" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Re-pick element" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Re-record from here" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
      expect(screen.queryByRole("combobox", { name: "What this step does" })).not.toBeInTheDocument();
    });

    test("replaces with a step, keeping the locator where the new action uses it", async () => {
      const user = userEvent.setup();
      const workingDataRef = renderPanel(
        { action: "needs-review", reason: "upload", locator: SAVE_BUTTON },
        { repair: repair() },
      );

      await user.selectOptions(screen.getByRole("combobox", { name: "Replace with step" }), "fill");

      expect(workingDataRef.current.config).toMatchObject({
        action: "fill",
        locator: SAVE_BUTTON,
        value: "",
      });
      expect(screen.getByText("page.getByRole('button', { name: 'Save' })")).toBeInTheDocument();
    });

    test("replaces with a step that does not take a locator, dropping it from the stored config", async () => {
      const user = userEvent.setup();
      const workingDataRef = renderPanel(
        { action: "needs-review", reason: "popup", locator: SAVE_BUTTON, timeoutMs: 5_000 },
        { repair: repair() },
      );

      await user.selectOptions(screen.getByRole("combobox", { name: "Replace with step" }), "navigate");

      expect(workingDataRef.current.config).toEqual({
        action: "navigate",
        url: "",
        timeoutMs: 5_000,
      });
    });

    test.each(["upload", "popup", "image-map"] as const)(
      "replaces a locator-less %s gap with Click, leaving the locator unnamed so validation fails",
      async (reason) => {
        const user = userEvent.setup();
        const workingDataRef = renderPanel(
          { action: "needs-review", reason },
          { repair: repair() },
        );

        await user.selectOptions(screen.getByRole("combobox", { name: "Replace with step" }), "click");

        expect(workingDataRef.current.config).toEqual({
          action: "click",
          locator: { kind: "role", role: "button", name: "" },
        });
        expect(BrowserNodeDataSchema.safeParse(workingDataRef.current.config).success).toBe(false);
      },
    );

    test("hides the canvas repair actions when there is no repair context, and still replaces with a step", async () => {
      const user = userEvent.setup();
      const workingDataRef = renderPanel({ action: "needs-review", reason: "upload" });

      expect(screen.queryByRole("button", { name: "Re-pick element" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Re-record from here" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
      expect(screen.getByRole("combobox", { name: "Replace with step" })).toBeInTheDocument();

      await user.selectOptions(screen.getByRole("combobox", { name: "Replace with step" }), "fill");

      expect(workingDataRef.current.config).toMatchObject({ action: "fill", value: "" });
    });

    test.each(["popup", "delivery-unproven", "input-before-recorder"] as const)(
      "hides Re-pick element for a %s gap, and keeps Re-record and Delete",
      (reason) => {
        renderPanel(
          { action: "needs-review", reason },
          { repair: repair() },
        );

        expect(screen.queryByRole("button", { name: "Re-pick element" })).not.toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Re-record from here" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
      },
    );

    test("hides Re-pick element when the canvas cannot replay up to the step", () => {
      renderPanel(
        { action: "needs-review", reason: "upload", locator: SAVE_BUTTON },
        { repair: repair({ canRepick: false }) },
      );

      expect(screen.queryByRole("button", { name: "Re-pick element" })).not.toBeInTheDocument();
    });

    test("each repair calls the canvas's existing path", async () => {
      const user = userEvent.setup();
      const actions = repair();
      renderPanel(
        { action: "needs-review", reason: "upload", locator: SAVE_BUTTON },
        { repair: actions },
      );

      await user.click(screen.getByRole("button", { name: "Re-pick element" }));
      await user.click(screen.getByRole("button", { name: "Re-record from here" }));
      await user.click(screen.getByRole("button", { name: "Delete" }));

      expect(actions.repick).toHaveBeenCalledTimes(1);
      expect(actions.rerecord).toHaveBeenCalledTimes(1);
      expect(actions.deleteNode).toHaveBeenCalledTimes(1);
    });

    test("replacing with a step saves as one undoable history entry", async () => {
      const user = userEvent.setup();
      const initialNodes: CanvasNode[] = [
        {
          id: "gap-1",
          type: "browser",
          position: { x: 0, y: 0 },
          data: {
            label: "Upload receipt",
            config: { action: "needs-review", reason: "upload", locator: SAVE_BUTTON },
          },
        },
      ];

      function Harness() {
        const [nodes, setNodes] = useState<CanvasNode[]>(initialNodes);
        const history = useCanvasHistory({
          nodes,
          edges: [],
          variables: {},
          browser: {},
          canvasLayout: null,
          resetKey: 0,
          enabled: true,
          apply: (entry) => setNodes(entry.nodes),
        });
        const node = nodes[0]!;
        const modalNode: NodeModalNode = {
          id: node.id,
          type: "browser",
          position: node.position,
          data: { label: String(node.data.label ?? ""), config: node.data.config ?? {} },
        };
        return (
          <>
            <button type="button" onClick={history.undo}>
              Undo edit
            </button>
            <output data-testid="config">{JSON.stringify(node.data.config)}</output>
            <NodeModal
              open
              node={modalNode}
              onClose={() => undefined}
              onSave={(updated) =>
                setNodes((current) =>
                  current.map((candidate) =>
                    candidate.id === updated.id
                      ? { ...candidate, data: { ...candidate.data, config: updated.data.config ?? {} } }
                      : candidate,
                  ),
                )
              }
              onSaveWorkflow={() => undefined}
              steps={{ previous: [], next: [], arrivedBy: null, onStep: vi.fn() }}
              workspaceId="ws-1"
              currentWorkflowId="wf-1"
              getNodeOutput={() => undefined}
            />
          </>
        );
      }

      render(
        <WorkflowContext.Provider value={{ workflowId: "wf-1" } as never}>
          <Harness />
        </WorkflowContext.Provider>,
      );

      await user.selectOptions(screen.getByRole("combobox", { name: "Replace with step" }), "fill");
      await user.click(screen.getByRole("button", { name: "Save" }));

      expect(screen.getByTestId("config")).toHaveTextContent('"action":"fill"');

      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 550));
      });
      await user.click(screen.getByRole("button", { name: "Undo edit", hidden: true }));

      expect(screen.getByTestId("config")).toHaveTextContent('"action":"needs-review"');
      expect(screen.getByTestId("config")).toHaveTextContent('"reason":"upload"');
    });

    test("keeps timeout and description settings on a needs-review step", async () => {
      const user = userEvent.setup();
      const workingDataRef = renderPanel(
        { action: "needs-review", reason: "upload", locator: SAVE_BUTTON, timeoutMs: 5_000, description: "Receipt" },
        { repair: repair(), activeTab: "settings" },
      );

      await user.clear(screen.getByDisplayValue("Receipt"));
      await user.type(screen.getByLabelText("Description"), "Upload receipt");

      expect(workingDataRef.current.config).toMatchObject({
        action: "needs-review",
        reason: "upload",
        locator: SAVE_BUTTON,
        timeoutMs: 5_000,
        description: "Upload receipt",
      });
    });
  });

  test("restores the original target when switching back to a positioned click", async () => {
    const user = userEvent.setup();
    const workingDataRef = { current: {} as Record<string, unknown> };
    const position = { status: "measured" as const, x: 20, y: 50, width: 300, height: 150 };

    render(
      <BrowserConfigPanel
        initialConfig={{ action: "click", locator: SAVE_BUTTON, position }}
        workingDataRef={workingDataRef}
        activeTab="step"
      />,
    );

    await user.selectOptions(screen.getAllByRole("combobox")[0]!, "fill");
    const nameInput = screen.getByDisplayValue("Save");
    await user.clear(nameInput);
    await user.type(nameInput, "Cancel");
    expect(workingDataRef.current.config).toMatchObject({
      action: "fill",
      locator: { kind: "role", role: "button", name: "Cancel" },
    });

    await user.selectOptions(screen.getAllByRole("combobox")[0]!, "click");

    expect(workingDataRef.current.config).toEqual({
      action: "click",
      locator: SAVE_BUTTON,
      position,
    });
    expect(screen.getByText("page.getByRole('button', { name: 'Save' })")).toBeTruthy();
    expect(screen.queryByDisplayValue("Save")).toBeNull();
  });
});
