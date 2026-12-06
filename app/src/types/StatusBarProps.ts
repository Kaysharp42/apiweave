/** The floating status bar is display-only; it only needs to know what is in front. */
export interface StatusBarProps {
  /**
   * True while the canvas, not a page route, is the visible surface. The save
   * state is only reported there: on a page route it would describe a workflow
   * tab the user cannot see.
   */
  readonly canvasVisible: boolean;
}
