import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { CanvasPrefs } from "../types/CanvasPrefs";
import { pageStorage } from "../utils/pageStorage";

interface CanvasPrefsState extends CanvasPrefs {
  setCanvasPrefs: (patch: Partial<CanvasPrefs>) => void;
}

/**
 * Canvas interaction preferences are UI taste, so the renderer owns them in
 * localStorage rather than routing them through the main process.
 */
const useCanvasPrefsStore = create<CanvasPrefsState>()(
  persist(
    (set) => ({
      // Today's behaviour: ReactFlow's default `panOnDrag` pans on left-drag.
      dragMode: "pan",
      locked: false,
      snapToGrid: false,
      // The `Background` dot gap, so a snapped node lands on the dots someone
      // can actually see rather than on an invisible lattice of its own.
      gridSize: 24,
      wheelZoom: true,
      tipsEnabled: true,
      minimapVisible: false,

      setCanvasPrefs: (patch: Partial<CanvasPrefs>) => set(patch),
    }),
    {
      name: "apiweave:v1:canvasPrefs",
      storage: createJSONStorage(() => pageStorage),
      partialize: ({
        dragMode,
        locked,
        snapToGrid,
        gridSize,
        wheelZoom,
        tipsEnabled,
        minimapVisible,
      }) => ({
        dragMode,
        locked,
        snapToGrid,
        gridSize,
        wheelZoom,
        tipsEnabled,
        minimapVisible,
      }),
    },
  ),
);

export default useCanvasPrefsStore;
