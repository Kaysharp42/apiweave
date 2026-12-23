import type { ReactNode } from "react";

/** What a workspace settings page shows in place of its list. */
export interface WorkspacePageFallbackProps {
  /** The page's title block, kept above the fallback. */
  readonly header: ReactNode;
  /** `loading` shows a spinner; `unavailable` says the workspace did not resolve. */
  readonly state: "loading" | "unavailable";
}
