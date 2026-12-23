import { useContext } from "react";
import { Ungroup } from "lucide-react";
import { GROUP_TINTS } from "../../constants/GroupTints";
import { FrameActionsContext } from "../../contexts/FrameActionsContext";
import type { GroupTint } from "../../types/GroupTint";
import { IconButton } from "../atoms/IconButton";

interface FrameToolsProps {
  readonly id: string;
  readonly label: string;
  readonly tint: GroupTint;
}

/** A selected frame's tint swatches and Ungroup. */
export function FrameTools({ id, label, tint }: FrameToolsProps) {
  const { edit, ungroup } = useContext(FrameActionsContext);
  return (
    <span className="aw-group__actions nodrag">
      <span className="aw-group__tints" role="group" aria-label={`Tint for ${label}`}>
        {(Object.keys(GROUP_TINTS) as GroupTint[]).map((name) => (
          <button
            key={name}
            type="button"
            className="aw-group__swatch"
            style={{ "--aw-swatch": GROUP_TINTS[name] } as React.CSSProperties}
            data-active={name === tint ? "true" : "false"}
            aria-pressed={name === tint}
            aria-label={name}
            title={name}
            onClick={() => name !== tint && edit(id, { color: name })}
          />
        ))}
      </span>
      <IconButton
        size="xs"
        variant="ghost"
        // A key plate of its own, so the frame's dashed top border does not run
        // through the glyph: the glyph sits on the border line with the rest of
        // the bar (N8).
        className="aw-group__ungroup"
        tooltip="Ungroup"
        aria-label={`Ungroup ${label}`}
        onClick={() => ungroup(id)}
      >
        <Ungroup className="w-3 h-3" />
      </IconButton>
    </span>
  );
}
