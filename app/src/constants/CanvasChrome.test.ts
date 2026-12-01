import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CanvasCornerGutter,
  CanvasFloatBottom,
  MiniMapSize,
  ShellFooterHeight,
  StatusBarClearance,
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

describe("ShellFooterHeight", () => {
  // The toaster's window-relative offset adds this number; if the footer token
  // changes and this does not, toasts silently land on the status bar.
  it("matches the footer height token", () => {
    const css = readFileSync(join("src", "styles", "base.css"), "utf-8");
    expect(css).toContain(`--aw-footer-height: ${ShellFooterHeight}px;`);
  });
});
