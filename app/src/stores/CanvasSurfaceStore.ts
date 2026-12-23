import { create } from "zustand";
import type { CanvasSurface } from "../types";

/**
 * Whether a page route is sitting over the persistent canvas.
 *
 * A store rather than a context: the status bar is inside `MainLayout` and can
 * take it as a prop, but the toaster is mounted beside the shell and has no
 * reach into that subtree. One readable flag serves both without threading a
 * prop through unrelated components.
 */
const useCanvasSurfaceStore = create<CanvasSurface>()((set) => ({
  isCovered: false,
  setCovered: (isCovered) => set({ isCovered }),
}));

export default useCanvasSurfaceStore;
