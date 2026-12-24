import { useEffect, useRef } from "react";

/** Where the keyboard is in the switcher, between its two columns. */
export function useSwitcherFocus(selectedId: string | null, tracked: boolean) {
  const inputRef = useRef<HTMLInputElement>(null);
  const columnsRef = useRef<HTMLDivElement>(null);

  // Passing over a workspace with no branches takes the field away; give
  // focus back to it when it returns.
  const refocusField = useRef(false);
  useEffect(() => {
    if (!refocusField.current || inputRef.current === null) return;
    refocusField.current = false;
    inputRef.current.focus();
  }, [selectedId, tracked]);

  /** Note, before another workspace is previewed, whether the field has focus. */
  const rememberField = (): void => {
    const focused = document.activeElement;
    if (focused === inputRef.current) refocusField.current = true;
    else if (focused !== document.body) refocusField.current = false;
  };

  const focusRow = (): void =>
    columnsRef.current
      ?.querySelector<HTMLElement>(`[data-workspace-row="${selectedId}"]`)
      ?.focus();

  const enterBranches = (): void => {
    const target =
      inputRef.current ??
      columnsRef.current?.querySelector<HTMLElement>("[data-branch-setup]");
    target?.focus();
  };

  return { inputRef, columnsRef, rememberField, focusRow, enterBranches };
}
