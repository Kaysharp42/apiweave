import type { ReactNode } from "react";

/** What a workspace settings page shows in place of its list. */
export interface WorkspacePageFallbackProps {
  /** The page's title block, kept above the fallback. */
  readonly header: ReactNode;
  /** Controls in the drag row, as on the loaded page. */
  readonly head?: ReactNode;
  /** `loading` shows a spinner; `unavailable` says the workspace did not resolve. */
  readonly state: "loading" | "unavailable";
}
