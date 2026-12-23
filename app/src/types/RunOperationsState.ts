import type { RunOperations } from "@shared/types/RunOperations";

/** `useRunOperations`'s answer: the workspace's API operations as they load and refresh. */
export interface RunOperationsState {
  readonly operations: RunOperations | null;
  /** True until the first answer for this workspace and environment arrives. */
  readonly isLoading: boolean;
  readonly error: string | null;
  readonly reload: () => Promise<void>;
}
