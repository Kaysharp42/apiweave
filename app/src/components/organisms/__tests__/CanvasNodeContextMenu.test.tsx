import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CanvasNodeContextMenu } from "../CanvasNodeContextMenu";
import { PaletteProvider } from "../../../contexts/PaletteContext";
import useNodePresetStore from "../../../stores/NodePresetStore";
import type { NodePreset } from "../../../types/NodePreset";

function renderMenu(
  props: Partial<{
    onSelect: () => void;
    onClose: () => void;
    workspaceId: string;
  }> = {},
) {
  return render(
    <PaletteProvider>
      <CanvasNodeContextMenu
        x={120}
        y={180}
        workspaceId={props.workspaceId ?? ""}
        onSelect={props.onSelect ?? vi.fn()}
        onClose={props.onClose ?? vi.fn()}
      />
    </PaletteProvider>,
  );
}

function preset(overrides: Partial<NodePreset> = {}): NodePreset {
  return {
    presetId: "preset-1",
    workspaceId: "ws-1",
    name: "Saved assertion",
    nodeType: "assertion",
    config: {},
    rev: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

/** The rows in the order the list draws them, and the one currently marked. */
function rows(): HTMLElement[] {
  return screen.getAllByRole("menuitem");
}

function activeRow(): HTMLElement | undefined {
  return rows().find((row) => row.dataset.active === "true");
}

afterEach(() => {
  // Every test starts with the catalogue alone; the exact-name test seeds a
  // preset of its own.
  useNodePresetStore.setState({
    presets: [],
    isLoading: false,
    loadedWorkspaceId: null,
    loadError: null,
  });
});

describe("CanvasNodeContextMenu", () => {
  it("shows the grouped palette and adds the clicked node", async () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    renderMenu({ onSelect, onClose });

    expect(
      screen.getByRole("menu", { name: "Add node to canvas" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Streaming")).toBeInTheDocument();
    expect(screen.getByText("Control flow")).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("menuitem", { name: /GET request/i }),
    );

    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "http-request",
        label: "GET request",
        method: "GET",
      }),
    );
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("filters from the focused search box and adds with Enter", async () => {
    const onSelect = vi.fn();
    renderMenu({ onSelect });

    await userEvent.keyboard("delay");
    expect(
      screen.getByRole("menuitem", { name: /Delay/i }),
    ).toBeInTheDocument();
    expect(screen.queryByText("GET request")).not.toBeInTheDocument();

    await userEvent.keyboard("{Enter}");
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ type: "delay", label: "Delay" }),
    );
  });

  it("highlights the node whose own name matches before one whose description does", async () => {
    const onSelect = vi.fn();
    renderMenu({ onSelect });

    // SSE's description says "…then trigger and assert", but the Assertion
    // node's name is what was typed, so it is both the first row and the
    // highlighted one — and the row Enter takes.
    await userEvent.keyboard("assert");

    expect(rows()[0]).toHaveTextContent("Assertion");
    expect(activeRow()).toBe(rows()[0]);

    await userEvent.keyboard("{Enter}");
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ type: "assertion", label: "Assertion" }),
    );
  });

  it("still lists a description-only match and reaches it with the arrow keys", async () => {
    const onSelect = vi.fn();
    renderMenu({ onSelect });

    await userEvent.keyboard("assert");

    expect(rows()[1]).toHaveTextContent("SSE stream");

    await userEvent.keyboard("{ArrowDown}");
    expect(activeRow()).toHaveTextContent("SSE stream");

    await userEvent.keyboard("{Enter}");
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ type: "sse", label: "SSE stream" }),
    );
  });

  it("puts an exact name ahead of a longer name that starts with the query", async () => {
    useNodePresetStore.setState({
      presets: [preset({ name: "assert" })],
      loadedWorkspaceId: "ws-1",
    });
    const onSelect = vi.fn();
    renderMenu({ onSelect, workspaceId: "ws-1" });

    await userEvent.keyboard("assert");

    // Both rows match, but only the preset's name is exactly what was typed;
    // the built-in "Assertion" merely starts with it.
    expect(rows()[0]).toHaveTextContent(/^assert$/);
    expect(rows()[1]).toHaveTextContent("Assertion");

    await userEvent.keyboard("{Enter}");
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ type: "assertion", label: "assert" }),
    );
  });

  it("keeps the catalogue order and the first row until a query is typed", async () => {
    const onSelect = vi.fn();
    renderMenu({ onSelect });

    expect(rows()[0]).toHaveTextContent("GET request");
    expect(activeRow()).toBe(rows()[0]);

    await userEvent.keyboard("{Enter}");
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ type: "http-request", method: "GET" }),
    );
  });

  it("wraps arrow navigation around the flattened list", async () => {
    const onSelect = vi.fn();
    renderMenu({ onSelect });

    // Up from the first row lands on the last node of the last section.
    await userEvent.keyboard("{ArrowUp}{Enter}");
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ type: "group" }),
    );
  });

  it("draws the canvas focus ring on the search field", () => {
    renderMenu();

    const search = screen.getByRole("textbox", { name: "Search nodes" });
    // The menu is portalled outside `.react-flow`, where `--aw-primary` is the
    // chrome accent. The canvas swaps the accent for the neutral selection ink,
    // so the ring must name that token explicitly rather than inheriting it.
    expect(search).toHaveClass("focus-visible:outline-(--aw-select)");
    expect(search).toHaveClass("focus-visible:outline-offset-(--aw-focus-ring-offset)");
    expect(search.className).not.toContain("focus:outline-hidden");
  });

  it("closes when Escape is pressed", async () => {
    const onClose = vi.fn();
    renderMenu({ onClose });

    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("returns focus to the element that opened it on Escape", async () => {
    const opener = document.createElement("button");
    opener.textContent = "Canvas opener";
    document.body.append(opener);
    opener.focus();
    renderMenu();

    await userEvent.keyboard("{Escape}");

    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it("returns focus to the opener after a node is picked", async () => {
    const opener = document.createElement("button");
    opener.textContent = "Canvas opener";
    document.body.append(opener);
    opener.focus();
    renderMenu();

    await userEvent.click(
      screen.getByRole("menuitem", { name: /GET request/i }),
    );

    expect(document.activeElement).toBe(opener);
    opener.remove();
  });
});

describe("CanvasNodeContextMenu opened on a line", () => {
  // jsdom lays nothing out: the menu is as high as this says.
  beforeAll(() => void vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(420));
  afterAll(() => vi.restoreAllMocks());

  it.each([
    ["below the key when it fits there", 900, 100, { top: "128px", bottom: "", maxHeight: "" }],
    ["above it when only that fits", 900, 600, { top: "", bottom: "304px", maxHeight: "" }],
    ["on the roomier side, no higher than the room", 700, 370, { top: "", bottom: "334px", maxHeight: "358px" }],
    ["below a key near the top of a low window", 400, 60, { top: "88px", bottom: "", maxHeight: "304px" }],
  ])("opens %s", (_name, window_, keyTop, style) => {
    vi.stubGlobal("innerHeight", window_);
    render(
      <PaletteProvider>
        <CanvasNodeContextMenu x={50} y={keyTop + 28} above={keyTop - 4} workspaceId="" onSelect={vi.fn()} onClose={vi.fn()} />
      </PaletteProvider>,
    );

    const menu = screen.getByRole("menu", { name: "Add a step on this line" });
    expect({ top: menu.style.top, bottom: menu.style.bottom, maxHeight: menu.style.maxHeight }).toEqual(style);
    vi.unstubAllGlobals();
  });
});
