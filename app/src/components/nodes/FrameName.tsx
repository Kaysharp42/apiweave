import { useState } from "react";
import { NODE_KIND_NAMES } from "../../constants/NodeKinds";

interface FrameNameProps {
  readonly label: string;
  readonly onRename: (label: string) => void;
}

/** A frame's name, renamed in place on a double-click. */
export function FrameName({ label, onRename }: FrameNameProps) {
  const [isRenaming, setIsRenaming] = useState(false);

  const finish = (value: string): void => {
    const next = value.trim() || NODE_KIND_NAMES.group;
    // Renaming makes a found chapter the user's own; leaving the name is not one.
    if (next !== label) onRename(next);
    setIsRenaming(false);
  };

  if (!isRenaming) {
    return (
      <button
        type="button"
        // No `nodrag`: this button *is* the drag handle's surface, and the
        // whole pill is what moves the frame.
        className="aw-group__name"
        onDoubleClick={() => setIsRenaming(true)}
        aria-label={`Frame ${label} — double-click to rename`}
      >
        {label}
      </button>
    );
  }
  return (
    <input
      autoFocus
      className="nodrag aw-group__input"
      defaultValue={label}
      onBlur={(event) => finish(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") setIsRenaming(false);
      }}
    />
  );
}
