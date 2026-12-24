import type { CodeFolder } from "@shared/types/CodeFolder";

export interface CodeFolderState {
  readonly folders: ReadonlyMap<string, CodeFolder | null>;
  /** Read the folder now; joins a read under way. */
  readonly read: (
    workspaceId: string,
  ) => Promise<CodeFolder | null | undefined>;
  /** Ask which folder to link; a refusal is thrown. */
  readonly choose: (workspaceId: string) => Promise<void>;
  readonly unlink: (workspaceId: string) => Promise<void>;
}
