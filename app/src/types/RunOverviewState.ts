import type { RunOverview } from "@shared/types/RunOverview";

/** `useRunOverview`'s answer: the workspace's run overview as it loads and refreshes. */
export interface RunOverviewState {
  readonly overview: RunOverview | null;
  /** True until the first answer for this workspace and environment arrives. */
  readonly isLoading: boolean;
  readonly error: string | null;
  readonly reload: () => Promise<void>;
}
