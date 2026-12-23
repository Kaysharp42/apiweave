import { extractorWarnings } from "@shared/extractors/extractorWarnings";
import type { ExtractorOutcome } from "@shared/types/ExtractorOutcome";
import { Notice } from "../molecules/Notice";

/** The extractors that found no value on a step that passed: a failed step's misses are noise beside its real error. */
export function ExtractorWarningNotice({
  status,
  outcomes,
}: {
  status: unknown;
  outcomes: unknown;
}) {
  if (status !== "success") return null;
  const warnings = extractorWarnings(
    outcomes as readonly ExtractorOutcome[] | undefined,
  );
  if (warnings.length === 0) return null;
  return (
    <div className="mb-3">
      <Notice tone="warning" title="Missing values">
        {warnings.map((warning) => (
          <p key={warning} className="wrap-break-word">{warning}</p>
        ))}
      </Notice>
    </div>
  );
}
