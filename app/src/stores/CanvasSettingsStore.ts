import { create } from "zustand";
import { toast } from "sonner";
import type { CanvasLayout } from "@shared/types/CanvasLayout";
import { apiweave } from "../utils/apiweaveClient";

/**
 * The canvas settings main owns. Not persisted here: `app_settings` is the only
 * copy, so the canvas, imports and agents cannot disagree.
 */
interface CanvasSettingsState {
  defaultLayout: CanvasLayout;
  load: () => Promise<void>;
  setDefaultLayout: (layout: CanvasLayout) => Promise<void>;
}

const useCanvasSettingsStore = create<CanvasSettingsState>()((set, get) => ({
  defaultLayout: "rows",

  load: async () => {
    try {
      const { defaultLayout } = await apiweave.canvasSettings.get();
      set({ defaultLayout });
    } catch {
      // The starting value is main's own fallback, so there is nothing to say.
    }
  },

  setDefaultLayout: async (layout) => {
    const previous = get().defaultLayout;
    set({ defaultLayout: layout });
    try {
      await apiweave.canvasSettings.set({ defaultLayout: layout });
    } catch {
      // A later choice stands; only this one is taken back.
      if (get().defaultLayout === layout) set({ defaultLayout: previous });
      toast.error("The default layout could not be saved");
    }
  },
}));

export default useCanvasSettingsStore;
