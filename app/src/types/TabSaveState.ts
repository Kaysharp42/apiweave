/**
 * What the status bar reports about one tab's save, beyond its dirty flag.
 *
 * Display-only: a save is already in flight or has already been refused when
 * this is set, and nothing reads it but the bar. Absent means neither, so the
 * tab's `isDirty` chooses between "Saved" and "Unsaved changes". It lives in
 * the in-memory `TabStore`, so it never outlives the session that saw the save.
 *
 * `"failed"` covers a refused save as well as a rejected one: a conflict, a
 * validation error and the destructive-autosave guard all leave the canvas's
 * edits unsaved, which is exactly what "Save failed" states. The next
 * successful save clears it, and so does the tab coming back in step with its
 * workflow without one ("Load latest" after a conflict marks it clean).
 */
export type TabSaveState = "saving" | "failed";
