/** A step, card or frame as edge routing sees it, placed on the canvas. */
export interface RouteBox {
  id: string;
  /** The open frame holding it. */
  parentId: string | undefined;
  left: number;
  right: number;
  top: number;
  bottom: number;
}
