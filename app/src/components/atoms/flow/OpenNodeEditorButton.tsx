import { ExternalLink } from "lucide-react";
import { Button } from "../Button";
import type { OpenNodeEditorButtonProps } from "../../../types/OpenNodeEditorButtonProps";

/**
 * Opens a node's full editor from inside the node body.
 *
 * The canvas opens the modal on double-click, and that listener lives on the
 * ReactFlow node wrapper rather than on anything this component can call, so
 * the button synthesises the event the canvas is already listening for. It is a
 * real `<button>` so the affordance is keyboard-reachable, which a bare
 * double-click target is not.
 *
 * Two appearances share that click: `"button"` is the ghost text link every
 * node uses; `"frame"` drops the button's fixed 24px height so an arbitrary
 * label — a browser step's screenshot — can fill it.
 */
export function OpenNodeEditorButton({
  nodeId,
  label,
  ariaLabel,
  className = "",
  appearance = "button",
}: OpenNodeEditorButtonProps) {
  const open = () => {
    const node = document.querySelector(
      `[data-id="${nodeId}"]`,
    ) as HTMLElement | null;
    node?.dispatchEvent(
      new MouseEvent("dblclick", {
        bubbles: true,
        cancelable: true,
        view: window,
      }),
    );
  };

  if (appearance === "frame") {
    return (
      <button
        type="button"
        onClick={open}
        className={[
          "nodrag block cursor-pointer rounded-node-ctl focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)",
          className,
        ]
          .filter(Boolean)
          .join(" ")}
        aria-label={ariaLabel}
      >
        {label}
      </button>
    );
  }

  return (
    <Button
      variant="ghost"
      size="xs"
      icon={<ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />}
      className={["nodrag", className].filter(Boolean).join(" ")}
      aria-label={ariaLabel}
      onClick={open}
    >
      {label}
    </Button>
  );
}
