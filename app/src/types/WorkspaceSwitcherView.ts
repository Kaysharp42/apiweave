/** What the workspace switcher is showing: nothing, its menu, or the New branch dialog. */
export type WorkspaceSwitcherView =
  | { readonly kind: "closed" }
  | { readonly kind: "menu" }
  | {
      readonly kind: "newBranch";
      readonly workspaceId: string;
      /** The branch name the dialog starts with. */
      readonly name: string;
    };
