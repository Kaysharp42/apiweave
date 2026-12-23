/** The duplicate and move dialog pair of a workspace settings page. */
export interface ItemTransferDialogsProps<
  T extends { readonly workspaceId: string },
> {
  readonly kind: "environment" | "secret";
  /** The item's display name, for the dialogs' headings. */
  readonly nameOf: (target: T) => string;
  readonly duplicating: T | null;
  readonly moving: T | null;
  readonly moveWarnings: readonly string[];
  readonly onDuplicate: (name: string, targetWorkspaceId: string) => Promise<void>;
  readonly onMove: (targetWorkspaceId: string) => Promise<void>;
  readonly onCloseDuplicate: () => void;
  readonly onCloseMove: () => void;
}
