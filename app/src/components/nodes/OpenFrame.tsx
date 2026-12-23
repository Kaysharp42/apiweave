import { useContext } from "react";
import { NodeResizer } from "@xyflow/react";
import { ChevronDown } from "lucide-react";
import { GROUP_TINTS } from "../../constants/GroupTints";
import { FrameActionsContext } from "../../contexts/FrameActionsContext";
import type { GroupTint } from "../../types/GroupTint";
import { FRAME_MIN_HEIGHT, FRAME_MIN_WIDTH } from "../../utils/canvasGroups";
import { IconButton } from "../atoms/IconButton";
import { FrameName } from "./FrameName";
import { FrameTools } from "./FrameTools";

interface OpenFrameProps {
  readonly id: string;
  readonly label: string;
  readonly tint: GroupTint;
  readonly selected: boolean;
  /** An open chapter of a map: it can be closed, and the map sizes it. */
  readonly onMap: boolean;
}

/** A frame drawn as the box around its members. */
export function OpenFrame({ id, label, tint, selected, onMap }: OpenFrameProps) {
  const { toggle, edit } = useContext(FrameActionsContext);
  return (
    <>
      <NodeResizer
        isVisible={selected && !onMap}
        minWidth={FRAME_MIN_WIDTH}
        minHeight={FRAME_MIN_HEIGHT}
        // The dashed border below already is the outline; the resizer only
        // needs to contribute handles. Not `color`: ResizeControl spreads it
        // after `lineStyle`, so it would paint the lines solid as well.
        handleStyle={{ backgroundColor: "var(--aw-select)" }}
        lineStyle={{ borderColor: "transparent" }}
      />
      <div
        className="aw-group"
        style={{ "--aw-group-tint": GROUP_TINTS[tint] } as React.CSSProperties}
        data-selected={selected}
      >
        <div className="aw-group__bar">
          <span className="aw-group-handle aw-group__pill" title={label}>
            <span aria-hidden="true" className="aw-group__dot" />
            <FrameName label={label} onRename={(next) => edit(id, { label: next })} />
          </span>

          {onMap && (
            <span className="aw-group__actions nodrag">
              <IconButton
                size="xs"
                variant="ghost"
                className="aw-group__ungroup"
                tooltip="Close chapter"
                aria-label={`Close ${label}`}
                onClick={() => toggle(id)}
              >
                <ChevronDown className="w-3 h-3" />
              </IconButton>
            </span>
          )}

          {selected && <FrameTools id={id} label={label} tint={tint} />}
        </div>
      </div>
    </>
  );
}
