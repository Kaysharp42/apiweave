import { memo } from "react";
import { StickyNote } from "lucide-react";
import { useReactFlow } from "@xyflow/react";
import { Input } from "../atoms/Input";
import { TextArea } from "../atoms/TextArea";
import { useNodeConfigPatch } from "../../hooks/useNodeConfigPatch";
import { NODE_KIND_NAMES } from "../../constants/NodeKinds";
import type { CanvasNode } from "../../types/CanvasNode";
import type { NodeProps } from "@xyflow/react";

/**
 * A note is a canvas object, not a step: it has no details dialog, so both its
 * title and its body are edited in place here (`onNodeDoubleClick` skips it).
 *
 * It reads as metadata on the canvas: a flat plate with a dashed hairline
 * edge, no tilt, tape or pin, and no warning tint. Both fields are bare wells,
 * so they stay quiet until the pointer or focus arrives.
 */
function NoteNode({ id, data, selected }: NodeProps<CanvasNode>) {
  const { updateNodeData } = useReactFlow<CanvasNode>();
  const patchConfig = useNodeConfigPatch(id);
  const content = typeof data.config?.content === "string" ? data.config.content : "";
  const title = typeof data.label === "string" ? data.label : "";
  const label = title.trim() || NODE_KIND_NAMES.note;

  return (
    <article
      aria-label={`Canvas note: ${label}`}
      className={[
        "relative w-[236px] rounded-node border border-dashed border-border bg-surface-raised text-xs",
        "transition-[box-shadow] duration-aw-fast ease-aw-standard motion-reduce:transition-none",
        selected ? "shadow-glow-select" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <header className="flex items-center gap-1.5 px-3 pt-3">
        <StickyNote
          aria-hidden="true"
          className="h-3.5 w-3.5 shrink-0 text-text-secondary"
        />
        <Input
          variant="bare"
          size="sm"
          className="nodrag font-semibold"
          value={title}
          onChange={(event) => updateNodeData(id, { label: event.target.value })}
          placeholder={NODE_KIND_NAMES.note}
          title={label}
          aria-label="Note title"
        />
      </header>

      {/* `pl-8` matches the title's field box: the header's px-3 (12px) plus
          the 14px glyph and the 6px gap. The title and the body start on the
          same vertical line (the title used to sit ~20px to the right). */}
      <div className="pl-8 pr-3 pb-3">
        <TextArea
          variant="bare"
          size="sm"
          autoResize
          // Grow with the content instead of offering a resize grip: the grip
          // was the one native widget on an otherwise flat plate (N6).
          className="nodrag min-h-24 font-sans"
          value={content}
          onChange={(event) => patchConfig("content", event.target.value)}
          placeholder="Write the context this branch needs..."
          aria-label={`Content for ${label}`}
        />
      </div>
    </article>
  );
}

export default memo(NoteNode);
