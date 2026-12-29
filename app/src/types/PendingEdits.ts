import type { Workflow } from "@shared/types/Workflow";

/**
 * What a tab with possibly-unsaved work offers the code about to close it
 * (its mounted canvas, or the draft it left behind): a way to
 * send its pending auto-save, to tell whether anything is still unsaved, and
 * to save explicitly when the user asks to.
 */
export interface PendingEdits {
  /** Sends a pending auto-save now and resolves once it has settled. */
  flush: () => Promise<void>;
  /** Whether the canvas differs from the last workflow the server accepted. */
  isUnsaved: () => boolean;
  /** The workflow with what is unsaved in it. */
  content?: () => Workflow | undefined;
  /** An explicit save, as the Save button and Ctrl+S make. */
  save: () => Promise<void>;
  /**
   * Stops the canvas saving, once any save in flight has settled, until the
   * returned function is called. A canvas only; a draft never saves by itself.
   */
  hold?: () => Promise<() => void>;
  /** Resolves once a save already on its way has ended. A canvas only. */
  settled?: () => Promise<void>;
  /** Leaves the canvas's unsaved content on its tab as a draft. A canvas only. */
  keepDraft?: () => void;
  /** Replaces the canvas with a server copy, dropping what it held. */
  show?: (workflow: Workflow) => void;
}
