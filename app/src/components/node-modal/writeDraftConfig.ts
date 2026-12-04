import type { MutableRefObject } from "react";

/** Replaces the draft's `config` and tells the editor the draft changed. */
export function writeDraftConfig(
  workingDataRef: MutableRefObject<Record<string, unknown>>,
  config: object,
  onDraftChange: (() => void) | undefined,
) {
  workingDataRef.current = {
    ...workingDataRef.current,
    config: { ...config },
  };
  onDraftChange?.();
}
