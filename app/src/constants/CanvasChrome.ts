/**
 * Geometry for the fixtures that float in the canvas corners, and for the
 * shell chrome that floats over the bottom of the main column.
 *
 * The minimap and the floating action stack share the bottom-right corner but
 * are rendered by different components, so neither could see the other's size
 * and they overlapped. The measurements live together here instead: the stack
 * derives its offset from the minimap rather than guessing at one.
 */

/** Inset from the canvas edges, shared by every corner fixture. */
export const CanvasCornerGutter = 12;

export const MiniMapSize = { width: 160, height: 100 } as const;

/**
 * The floating status bar's own geometry, in the main column's coordinates.
 *
 * `height` is also written on the element, so this is the rendered height and
 * not an estimate: 12px text on its 18px line, centred in 30px. Anything docked
 * above the bar (the run-follow pill, the toaster) derives from these, which is
 * why there is no second "status bar" number anywhere.
 */
export const StatusBarGeometry = {
  bottom: 16,
  height: 30,
  gap: 8,
} as const;

/**
 * Distance from the main column's floor to the bottom edge of anything stacked
 * above the status bar.
 */
export const StatusBarClearance =
  StatusBarGeometry.bottom + StatusBarGeometry.height + StatusBarGeometry.gap;

/**
 * The run-follow pill's height: 13px text on its 19px line, 6px of vertical
 * padding and a 1px border each side. Written on the pill rather than left to
 * those three sums, so anything measuring the canvas floor reads one fact.
 */
export const RunFollowPillHeight = 33;

/**
 * Distance from the main column's floor to the bottom edge of anything that
 * must clear a visible run-follow pill.
 *
 * The pill floats above the status bar, centred in the same band. It appears
 * only mid-run, but the companion and the toaster sit on the same floor all the
 * time: reserving its band unconditionally keeps them clear without an observer
 * that would relayout the chrome the moment a run started. The alternative —
 * measuring a horizontal overlap — would need the companion's width, the
 * column's width and the pill's width, and would still only hold at one size.
 */
export const RunFollowPillClearance =
  StatusBarClearance + RunFollowPillHeight + StatusBarGeometry.gap;

/**
 * Bottom offset for the floats that share the canvas's lower-left corner — the
 * tutorial follow-along strip and its expanded panel.
 *
 * The status bar sits at the bottom centre of the same column, and the
 * run-follow pill sits directly above it. At a narrow width a 20rem companion
 * reaches under both, so the companion clears their whole band at every width:
 * one number instead of a horizontal-overlap measurement that would need resize
 * observation. Above the narrower corner gutter now.
 */
export const CanvasFloatBottom = Math.max(
  CanvasCornerGutter,
  RunFollowPillClearance,
);

/** The Add-nodes action stack is one 36px control wide. */
const ActionStackWidth = 36;

/**
 * Sonner's offsets, in window coordinates.
 *
 * The default stack sits above the status bar and the run-follow pill — which
 * both sit on the window floor, since the shell's footer strip is gone — and
 * left of the canvas action stack. Clearing the pill's band unconditionally is
 * what stops a toast from landing on "Resume follow" at a narrow width; it is
 * only 41px higher than the bar's clearance, so the stack still reads as docked
 * to the floor. Only a visible minimap needs more room, so the right inset
 * moves out past the map then.
 */
export const ToastOffsets = {
  bottom: RunFollowPillClearance,
  right: CanvasCornerGutter + ActionStackWidth + 8,
  minimapRight: CanvasCornerGutter + MiniMapSize.width + 8,
} as const;

/**
 * Bottom offset for the action stack — one gutter above the minimap when it is
 * showing, and one gutter above the canvas floor when it is not.
 *
 * Taking the preference rather than assuming the map is there is what keeps the
 * stack from floating in the empty space where a hidden minimap used to be.
 */
export function canvasActionsBottom(minimapVisible: boolean): number {
  return (
    CanvasCornerGutter +
    (minimapVisible ? MiniMapSize.height + CanvasCornerGutter : 0)
  );
}

/**
 * Height of the band the floating toolbar covers at the top of the canvas: its
 * `top-3` inset plus a row of 32px controls and their padding.
 *
 * Only the run camera reads this. The toolbar positions itself with Tailwind
 * classes and does not need a number, but anything *centring content* in the
 * canvas does — otherwise it aims at the middle of the container and puts the
 * node it is framing directly underneath the Run button.
 *
 * One row is a guarantee, not an observation: the toolbar is `flex-nowrap` and
 * sheds labels into an overflow menu as it runs out of width (see
 * `nextToolbarDensity`) precisely so this number stays true at every window
 * size. A wrapping toolbar would silently make the camera aim too high.
 */
export const CanvasToolbarBand = 56;

/**
 * Left inset for anything floating in the bottom-left corner beside the
 * ReactFlow control column — currently the tutorial follow-along companion.
 *
 * Clearing the controls sideways rather than upwards is deliberate: the column
 * is one button wide (28px measured in the renderer, borders included) and only
 * ever grows *downwards* as buttons are added, so a horizontal clearance stays
 * true and a vertical one would not. Without it the companion covers zoom,
 * fit-view and auto-layout — the controls several lessons tell the reader to
 * press while the companion is open.
 */
export const CanvasControlsClearance = CanvasCornerGutter * 2 + 28;

/** Margin around a whole-workflow view, inside the area the chrome leaves free.
 * Pixels rather than a share of the screen: a big workflow needs every bit of it
 * for its names to read. */
export const WHOLE_VIEW_MARGIN_PX = 32;

/** The same at the sides, where the zoom controls and the action stack float:
 * wide enough that neither covers a step. */
export const WHOLE_VIEW_SIDE_MARGIN_PX = CanvasControlsClearance;

/** That view as ReactFlow's `fitView` padding, so the wand, the fit button and
 * the run camera frame a workflow the same way. */
export function wholeViewPadding(minimapVisible: boolean) {
  return {
    top: `${CanvasToolbarBand + WHOLE_VIEW_MARGIN_PX}px`,
    bottom: `${canvasActionsBottom(minimapVisible) + WHOLE_VIEW_MARGIN_PX}px`,
    x: `${WHOLE_VIEW_SIDE_MARGIN_PX}px`,
  } as const;
}
