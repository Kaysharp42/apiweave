import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CanvasCornerGutter,
  MiniMapSize,
  ShellFooterHeight,
  canvasActionsBottom,
} from "./CanvasChrome";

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
