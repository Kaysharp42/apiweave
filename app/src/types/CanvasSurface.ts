/**
 * The persistent canvas's coverage, shared by the layout and the chrome that
 * floats over it.
 *
 * A page route reports it from its own mount effect rather than the layout
 * deriving it from the path: a new page route cannot forget to tell the shell,
 * because the component that covers the canvas is the component that sets this.
 */
export interface CanvasSurface {
  /** True while a page route's surface covers the persistent canvas. */
  readonly isCovered: boolean;
  /**
   * Called with `true` while a page route's surface covers the canvas, and with
   * `false` when that surface goes away.
   */
  readonly setCovered: (covered: boolean) => void;
}
