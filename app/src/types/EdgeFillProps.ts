import type { EdgePresentation } from "./EdgePresentation";

export interface EdgeFillProps {
  path: string;
  stroke: string;
  presentation: EdgePresentation;
  /** A traversal is running: the leading dot is mounted. */
  filling: boolean;
  /** The reveal's dash offset finished transitioning. */
  stopFilling: () => void;
}
