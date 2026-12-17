import { createContext } from "react";

/**
 * The element a scrolling `PageColumn` scrolls, for content that draws only
 * what is in view (Home's run table). Null outside a scrolling column and
 * until the column has mounted.
 */
export const PageScrollerContext = createContext<HTMLElement | null>(null);
