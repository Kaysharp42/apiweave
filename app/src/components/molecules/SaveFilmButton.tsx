import { Download } from "lucide-react";
import type { UseFilmExportResult } from "../../types/UseFilmExportResult";
import { Button } from "../atoms/Button";

/** Saves the video, then cancels while it is being made. One button in one place, so focus survives the switch. */
export function SaveFilmButton({ progress, save, cancel }: Pick<UseFilmExportResult, "progress" | "save" | "cancel">) {
  if (progress === null) {
    return (
      <Button variant="secondary" size="sm" icon={<Download className="h-3.5 w-3.5" />} onClick={save}>
        Save video
      </Button>
    );
  }
  return (
    <Button variant="secondary" size="sm" onClick={cancel}>
      {`Cancel saving (${Math.round(progress * 100)}%)`}
    </Button>
  );
}
