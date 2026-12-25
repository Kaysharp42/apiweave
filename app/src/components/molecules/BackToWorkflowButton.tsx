import { ArrowLeft } from "lucide-react";
import { useUncoverCanvas } from "../../hooks/useUncoverCanvas";
import { useWorkspaceTabs } from "../../hooks/useWorkspaceTabs";
import { noDragStyle } from "../../utils/windowDragStyles";
import { Button } from "../atoms/Button";

/**
 * The way from a page back to the workflow last on the canvas, however the page
 * was opened. Nothing when no workflow is open. Sits in the drag row.
 */
export function BackToWorkflowButton() {
  const { activeTab } = useWorkspaceTabs();
  const uncoverCanvas = useUncoverCanvas();
  if (activeTab === undefined) return null;
  return (
    <Button
      variant="ghost"
      size="sm"
      icon={<ArrowLeft aria-hidden="true" className="h-4 w-4" />}
      style={noDragStyle}
      className="min-w-0"
      onClick={uncoverCanvas}
    >
      <span className="max-w-80 truncate">Back to {activeTab.name}</span>
    </Button>
  );
}
