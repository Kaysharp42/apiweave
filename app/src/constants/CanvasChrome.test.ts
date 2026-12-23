import { describe, expect, it } from "vitest";
import {
  CanvasCornerGutter,
  CanvasFloatBottom,
  MiniMapSize,
  RunFollowPillClearance,
  RunFollowPillHeight,
  StatusBarClearance,
  StatusBarGeometry,
  ToastOffsets,
  canvasActionsBottom,
} from "./CanvasChrome";

describe("CanvasFloatBottom", () => {
  // The tutorial companion sits in the canvas's bottom-left corner; the status
  // bar and the run-follow pill sit in the bottom centre, one above the other.
  // At a narrow width all three boxes meet, so the companion clears the band
  // they both own.
  it("clears the status bar and the run-follow pill", () => {
    expect(RunFollowPillClearance).toBe(
      StatusBarClearance + RunFollowPillHeight + StatusBarGeometry.gap,
    );
    expect(CanvasFloatBottom).toBe(
      Math.max(CanvasCornerGutter, RunFollowPillClearance),
    );
    expect(CanvasFloatBottom).toBeGreaterThanOrEqual(StatusBarClearance);
    expect(CanvasFloatBottom).toBeGreaterThan(
      StatusBarClearance + RunFollowPillHeight,
    );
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
  // With no footer strip the status bar and the run-follow pill sit on the
  // window floor, so the toaster's window-relative offset is the band they
  // both own. If the pill height changes alone, toasts land on "Resume follow".
  it("sits above the status bar and the run-follow pill", () => {
    expect(ToastOffsets.bottom).toBe(RunFollowPillClearance);
    expect(ToastOffsets.bottom).toBe(
      StatusBarClearance + RunFollowPillHeight + StatusBarGeometry.gap,
    );
  });
});
