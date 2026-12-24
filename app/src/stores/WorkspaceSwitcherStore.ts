import { create } from "zustand";
import { rememberSwitcherOpener } from "../utils/focusWorkspaceSwitcherTrigger";
import type { WorkspaceSwitcherState } from "../types";

/**
 * The one switcher for workspace and branch. Every way in (the sidebar button,
 * the rail button, the shortcut, the command palette, Settings) only changes
 * this; `WorkspaceSwitcherHost`, mounted once by the shell, draws it.
 */
const useWorkspaceSwitcherStore = create<WorkspaceSwitcherState>()((set) => ({
  view: { kind: "closed" },
  statuses: new Map(),
  toggleMenu: () =>
    set(({ view }) => {
      if (view.kind === "newBranch") return { view };
      if (view.kind === "menu") return { view: { kind: "closed" } };
      rememberSwitcherOpener();
      return { view: { kind: "menu" } };
    }),
  openMenu: () => {
    rememberSwitcherOpener();
    set({ view: { kind: "menu" } });
  },
  openNewBranch: (workspaceId, name = "", from) =>
    set(({ view }) => {
      // From the menu, what opened the menu is still the way back.
      if (view.kind === "closed") rememberSwitcherOpener();
      return {
        view: {
          kind: "newBranch",
          workspaceId,
          name,
          ...(from === undefined ? {} : { from }),
        },
      };
    }),
  close: () => set({ view: { kind: "closed" } }),
}));

export default useWorkspaceSwitcherStore;
