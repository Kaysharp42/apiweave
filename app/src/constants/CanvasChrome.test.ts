import { describe, expect, it } from "vitest";
import {
  CanvasCornerGutter,
  CanvasFloatBottom,
  MiniMapSize,
  StatusBarClearance,
  ToastOffsets,
  canvasActionsBottom,
} from "./CanvasChrome";

describe("CanvasFloatBottom", () => {
  // The tutorial companion sits in the canvas's bottom-left corner and the
  // status bar in its bottom centre; at a narrow width their boxes meet.
  it("clears the status bar's whole band", () => {
    expect(CanvasFloatBottom).toBe(
      Math.max(CanvasCornerGutter, StatusBarClearance),
    );
    expect(CanvasFloatBottom).toBeGreaterThanOrEqual(StatusBarClearance);
  });
});

describe("canvasActionsBottom", () => {
  it("sits above the minimap when the map is showing", () => {
    expect(canvasActionsBottom(true)).toBe(
      CanvasCornerGutter * 2 + MiniMapSize.height,
    );
  });

  it("drops to the canvas floor when the minimap is hidden", () => {
    expect(canvasActionsBottom(false)).toBe(CanvasCornerGutter);
  });
});

describe("ToastOffsets", () => {
  // With no footer strip the status bar sits on the window floor, so the
  // toaster's window-relative offset is exactly the bar's clearance. If either
  // number changes alone, toasts land on the bar.
  it("sits just above the status bar's band", () => {
    expect(ToastOffsets.bottom).toBe(StatusBarClearance);
    expect(ToastOffsets.bottom).toBe(54);
  });
});
