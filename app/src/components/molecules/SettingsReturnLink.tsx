import { ArrowLeft } from "lucide-react";
import { useLocation, useNavigate } from "react-router";
import type { SettingsReturn } from "../../types/SettingsReturn";
import { noDragStyle } from "../../utils/windowDragStyles";
import { Button } from "../atoms/Button";

/** Location state is whatever the last navigation left there, so its shape is checked. */
function returnTarget(state: unknown): SettingsReturn | null {
  const target = (state as { returnTo?: Partial<SettingsReturn> } | null)?.returnTo;
  return typeof target?.label === "string" && typeof target.path === "string" && typeof target.focusId === "string"
    ? (target as SettingsReturn)
    : null;
}

/** The way back to setup or What's new, on a page one of them opened. Sits in the drag row. */
export function SettingsReturnLink() {
  const navigate = useNavigate();
  const target = returnTarget(useLocation().state);
  if (target === null) return null;
  return (
    <Button
      variant="ghost"
      size="sm"
      icon={<ArrowLeft aria-hidden="true" className="h-4 w-4" />}
      style={noDragStyle}
      onClick={() => navigate(target.path, { state: { focusId: target.focusId } })}
    >
      {target.label}
    </Button>
  );
}
