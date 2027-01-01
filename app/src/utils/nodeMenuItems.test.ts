import { describe, expect, it, vi } from "vitest";
import {
  BookmarkPlus,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  Files,
  Pencil,
  Play,
  Trash2,
} from "lucide-react";
import { buildNodeMenuItems } from "./nodeMenuItems";
import type { ContextMenuItem } from "../types/ContextMenuItem";
import type { NodeMenuItemsOptions } from "../types/NodeMenuItemsOptions";

const shortcuts = { duplicate: "Ctrl+D", copy: "Ctrl+C", delete: "Delete" };

function stepAction(key: string): ContextMenuItem {
  return { key, icon: Play, label: key, onSelect: () => {} };
}

function options(
  overrides: Partial<NodeMenuItemsOptions> = {},
): NodeMenuItemsOptions {
  return {
    editable: true,
    runnable: true,
    presetable: true,
    collapsible: true,
    isExpanded: false,
    stepActions: [],
    shortcuts,
    onEdit: () => {},
    onRunFrom: () => {},
    onDuplicate: () => {},
    onCopy: () => {},
    onSavePreset: () => {},
    onToggleExpand: () => {},
    onDelete: () => {},
    ...overrides,
  };
}

describe("buildNodeMenuItems", () => {
  it("builds every group in product order, one divider per group", () => {
    const items = buildNodeMenuItems(
      options({ stepActions: [stepAction("repick-element")] }),
    );

    expect(items.map((item) => item.key)).toEqual([
      "edit",
      "run-from",
      "repick-element",
      "duplicate",
      "copy",
      "save-preset",
      "toggle-expand",
      "delete",
    ]);
    expect(items.map((item) => item.separated ?? false)).toEqual([
      false,
      false,
      false,
      true,
      false,
      false,
      true,
      true,
    ]);
    expect(items[0]?.icon).toBe(Pencil);
    expect(items[0]?.label).toBe("Edit");
    expect(items[1]?.icon).toBe(Play);
    expect(items[3]?.icon).toBe(Files);
    expect(items[4]?.icon).toBe(Copy);
    expect(items[5]?.icon).toBe(BookmarkPlus);
    expect(items[6]?.icon).toBe(ChevronsUpDown);
    expect(items[7]?.icon).toBe(Trash2);
    expect(items[3]?.shortcut).toBe("Ctrl+D");
    expect(items[4]?.shortcut).toBe("Ctrl+C");
    expect(items[7]?.shortcut).toBe("Delete");
    expect(items[7]?.destructive).toBe(true);
  });

  it("omits the groups whose actions do not apply", () => {
    const items = buildNodeMenuItems(
      options({
        editable: false,
        runnable: false,
        presetable: false,
        collapsible: false,
        stepActions: [],
      }),
    );

    expect(items.map((item) => item.key)).toEqual([
      "duplicate",
      "copy",
      "delete",
    ]);
  });

  it("puts Edit first for a node with an editor and omits it otherwise", () => {
    const editable = buildNodeMenuItems(options());
    expect(editable[0]).toMatchObject({ key: "edit", label: "Edit" });

    const plain = buildNodeMenuItems(options({ editable: false }));
    expect(plain.map((item) => item.key)).not.toContain("edit");
  });

  it("never separates the first row when there is nothing above it", () => {
    const items = buildNodeMenuItems(
      options({ editable: false, runnable: false, stepActions: [] }),
    );

    expect(items[0]?.key).toBe("duplicate");
    expect(items[0]?.separated).toBeUndefined();
  });

  it("makes the first step action the first row when nothing precedes it", () => {
    const items = buildNodeMenuItems(
      options({
        editable: false,
        runnable: false,
        stepActions: [stepAction("repick-element")],
      }),
    );

    expect(items[0]?.key).toBe("repick-element");
    expect(items[0]?.separated).toBeUndefined();
  });

  it("labels the toggle for the state it will produce", () => {
    const collapsed = buildNodeMenuItems(options({ isExpanded: false })).find(
      (item) => item.key === "toggle-expand",
    );
    const expanded = buildNodeMenuItems(options({ isExpanded: true })).find(
      (item) => item.key === "toggle-expand",
    );

    expect(collapsed?.label).toBe("Expand");
    expect(collapsed?.icon).toBe(ChevronsUpDown);
    expect(expanded?.label).toBe("Collapse");
    expect(expanded?.icon).toBe(ChevronsDownUp);
  });

  it("wires each row to the callback it names", () => {
    const callbacks = {
      onEdit: vi.fn(),
      onRunFrom: vi.fn(),
      onDuplicate: vi.fn(),
      onCopy: vi.fn(),
      onSavePreset: vi.fn(),
      onToggleExpand: vi.fn(),
      onDelete: vi.fn(),
    };
    const stepSelect = vi.fn();
    const items = buildNodeMenuItems(
      options({
        ...callbacks,
        stepActions: [
          { key: "repick-element", icon: Play, label: "Re-pick", onSelect: stepSelect },
        ],
      }),
    );

    for (const item of items) item.onSelect();

    expect(stepSelect).toHaveBeenCalledOnce();
    expect(callbacks.onEdit).toHaveBeenCalledOnce();
    expect(callbacks.onRunFrom).toHaveBeenCalledOnce();
    expect(callbacks.onDuplicate).toHaveBeenCalledOnce();
    expect(callbacks.onCopy).toHaveBeenCalledOnce();
    expect(callbacks.onSavePreset).toHaveBeenCalledOnce();
    expect(callbacks.onToggleExpand).toHaveBeenCalledOnce();
    expect(callbacks.onDelete).toHaveBeenCalledOnce();
  });
});
