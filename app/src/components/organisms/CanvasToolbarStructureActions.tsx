import { Frame, Redo2, Undo2, Ungroup } from "lucide-react";
import { IconButton } from "../atoms/IconButton";
import { CanvasToolbarDivider } from "./CanvasToolbarDivider";
import { shortcutLabel } from "../../constants/keyboardShortcuts";
import type { CanvasToolbarStructureActionsProps } from "../../types";

function UndoRedoButtons({
  canUndo,
  canRedo,
  onUndo,
  onRedo,
}: Pick<
  CanvasToolbarStructureActionsProps,
  "canUndo" | "canRedo" | "onUndo" | "onRedo"
>) {
  return (
    <div className="flex shrink-0 items-center">
      <IconButton
        onClick={onUndo}
        disabled={!canUndo}
        tooltip={`Undo (${shortcutLabel("undo")})`}
        aria-label="Undo"
        variant="ghost"
        size="sm"
      >
        <Undo2 className="w-4 h-4" />
      </IconButton>
      <IconButton
        onClick={onRedo}
        disabled={!canRedo}
        tooltip={`Redo (${shortcutLabel("redo")})`}
        aria-label="Redo"
        variant="ghost"
        size="sm"
      >
        <Redo2 className="w-4 h-4" />
      </IconButton>
    </div>
  );
}

function FrameButtons({
  canGroup,
  canUngroup,
  onGroup,
  onUngroup,
}: Pick<
  CanvasToolbarStructureActionsProps,
  "canGroup" | "canUngroup" | "onGroup" | "onUngroup"
>) {
  return (
    <div className="flex shrink-0 items-center">
      <IconButton
        onClick={onGroup}
        disabled={!canGroup}
        tooltip={
          canGroup
            ? `Frame selection (${shortcutLabel("group")})`
            : "Select two ungrouped nodes to frame"
        }
        aria-label="Frame selection"
        variant="ghost"
        size="sm"
      >
        <Frame className="w-4 h-4" />
      </IconButton>
      <IconButton
        onClick={onUngroup}
        disabled={!canUngroup}
        tooltip={
          canUngroup
            ? `Ungroup selection (${shortcutLabel("ungroup")})`
            : "Select a frame or framed node to ungroup"
        }
        aria-label="Ungroup selection"
        variant="ghost"
        size="sm"
      >
        <Ungroup className="w-4 h-4" />
      </IconButton>
    </div>
  );
}

/**
 * Undo, redo, frame and ungroup: the structure edits.
 *
 * Icon-only at every density, like the camera lock: undo is a reflex, and a
 * reflex two clicks deep in an overflow menu is not one. The disabled state is
 * the only affordance telling you whether there is anything left to undo. At
 * the last tier the bar has run out of room for that argument — the buttons
 * move into the menu so Run keeps its place.
 */
export function CanvasToolbarStructureActions(
  props: CanvasToolbarStructureActionsProps,
) {
  return (
    <>
      <UndoRedoButtons {...props} />

      <CanvasToolbarDivider />

      <FrameButtons {...props} />

      <CanvasToolbarDivider />
    </>
  );
}
