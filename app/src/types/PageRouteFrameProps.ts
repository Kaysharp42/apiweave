import type { ReactNode } from "react";

/** The opaque surface a page route paints over the canvas that outlives it. */
export interface PageRouteFrameProps {
  readonly children: ReactNode;
}
