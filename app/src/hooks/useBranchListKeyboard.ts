import { useEffect, useRef, type KeyboardEvent } from "react";
import { branchEntryKey } from "../utils/branchEntries";
import type { BranchEntry } from "../types";

interface BranchListKeyboard {
  /** Prefix of the rows' ids. */
  readonly id: string;
  /** The workspace and what is typed: an Enter waits only as long as these stay. */
  readonly asked: string;
  readonly entries: readonly BranchEntry[];
  /** Position of the highlighted row. */
  readonly highlight: number;
  /** The list has not been read yet. */
  readonly loading: boolean;
  readonly busy: string | null;
  readonly onHighlight: (key: string) => void;
  readonly onPick: (entry: BranchEntry) => void;
  readonly onLeave: () => void;
}

/**
 * The highlighted row, and the field's keys: arrows move it, Enter opens it,
 * Left at the start leaves.
 */
export function useBranchListKeyboard({
  id,
  asked,
  entries,
  highlight,
  loading,
  busy,
  onHighlight,
  onPick,
  onLeave,
}: BranchListKeyboard) {
  const active = Math.min(highlight, entries.length - 1);
  const move = (index: number): void => {
    const entry = entries[index];
    if (entry !== undefined) onHighlight(branchEntryKey(entry));
  };

  useEffect(() => {
    document
      .getElementById(`${id}-${active}`)
      ?.scrollIntoView?.({ block: "nearest" });
  }, [id, active]);

  // Enter pressed before the list was read is answered when it arrives, unless
  // something else was typed or another workspace shown meanwhile.
  const waiting = useRef<string | null>(null);
  useEffect(() => {
    if (loading || waiting.current === null) return;
    const entry = entries[active];
    if (waiting.current === asked && entry !== undefined && busy === null)
      onPick(entry);
    waiting.current = null;
  });

  const enter = (): void => {
    const entry = entries[active];
    if (loading) waiting.current = asked;
    else if (entry !== undefined && busy === null) onPick(entry);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step !== undefined) {
      event.preventDefault();
      move(Math.max(0, Math.min(active + step, entries.length - 1)));
    } else if (event.key === "Enter") {
      event.preventDefault();
      enter();
    } else if (
      event.key === "ArrowLeft" &&
      event.currentTarget.selectionStart === 0 &&
      event.currentTarget.selectionEnd === 0
    ) {
      event.preventDefault();
      onLeave();
    }
  };

  return { active, move, handleKeyDown };
}
