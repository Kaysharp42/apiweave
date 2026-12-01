import useTabStore from "../stores/TabStore";

/**
 * Reports a save's progress on its tab for the status bar, and returns the
 * save's own answer unchanged.
 *
 * The save model does not change here: the caller already decided to save, and
 * this only records that it is in flight. `true` clears the report; `false` is
 * a refused save — a conflict, a validation error, the destructive-autosave
 * guard — and a throw never reached the server. Both leave the canvas's edits
 * unsaved, so both are "Save failed" until a save succeeds. A throw is rethrown
 * for the caller's own error handling.
 *
 * Without an `id` there is no tab to report on (the canvas has not been given a
 * workflow yet), so this is just the save.
 */
export async function trackSaveState(
  id: string | undefined,
  run: () => Promise<boolean>,
): Promise<boolean> {
  if (id === undefined) return run();

  const { setSaveState } = useTabStore.getState();
  setSaveState(id, "saving");
  try {
    const saved = await run();
    setSaveState(id, saved ? null : "failed");
    return saved;
  } catch (error) {
    setSaveState(id, "failed");
    throw error;
  }
}

export default trackSaveState;
