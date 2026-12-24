import type { CanvasNodeTemplate } from "./CanvasNodeTemplate";

export interface CanvasCommandActions {
  isHydrated: boolean;
  isRunning: boolean;
  canUndo: boolean;
  canRedo: boolean;
  isLocked: boolean;
  snapToGrid: boolean;
  save: () => void;
  run: () => void;
  autoLayout: () => void;
  openJsonEditor: () => void;
  openImport: () => void;
  openRuns: () => void;
  openTutorials: () => void;
  undo: () => void;
  redo: () => void;
  group: () => void;
  ungroup: () => void;
  toggleLock: () => void;
  toggleSnapToGrid: () => void;
  editSelectedNode: () => void;
  addNode: (template: CanvasNodeTemplate) => void;
  /** The workspace has version history, so it has branches. */
  canBranch: boolean;
  switchWorkspace: () => void;
  newBranch: () => void;
}
