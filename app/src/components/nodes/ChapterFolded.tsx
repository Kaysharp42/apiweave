import { useContext } from "react";
import { Handle, Position } from "@xyflow/react";
import { FrameActionsContext } from "../../contexts/FrameActionsContext";
import type { ChapterProgress } from "../../types/ChapterProgress";
import type { GroupTint } from "../../types/GroupTint";
import { ChapterCard } from "./ChapterCard";

interface ChapterFoldedProps {
  readonly id: string;
  readonly name: string;
  readonly tint: GroupTint;
  readonly chapter: ChapterProgress;
  readonly selected: boolean;
}

/** A frame folded on the Map: its card, wired to the canvas. */
export function ChapterFolded({ id, name, tint, chapter, selected }: ChapterFoldedProps) {
  const { toggle, revealStep, edit, ungroup } = useContext(FrameActionsContext);
  return (
    <>
      {/* Where the merged lines meet the card. Nothing is connected by hand here. */}
      <Handle type="target" position={Position.Left} isConnectable={false} className="invisible" />
      <ChapterCard
        name={name}
        tint={tint}
        chapter={chapter}
        selected={selected}
        onOpen={() => toggle(id)}
        onOpenFailed={revealStep}
        onRename={(label) => edit(id, { label })}
        onUngroup={() => ungroup(id)}
      />
      <Handle type="source" position={Position.Right} isConnectable={false} className="invisible" />
    </>
  );
}
