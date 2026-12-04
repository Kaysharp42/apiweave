import { Check, X } from "lucide-react";
import { Badge } from "../atoms/Badge";
import type { ScriptOutcomesProps } from "../../types";

const PHASE_LABEL = {
  preRequest: "Pre-request script",
  postResponse: "Post-response script",
} as const;

/** What a request's scripts did on the last run: their error, `aw.test` results and console output. */
export function ScriptOutcomes({ scripts }: ScriptOutcomesProps) {
  return (
    <div className="mb-3 max-h-48 space-y-3 overflow-y-auto rounded-(--aw-radius-md) bg-well p-3 shadow-inset">
      {scripts.map((script) => {
        const failed = script.tests.filter((test) => !test.passed).length;
        return (
          <section
            key={script.phase}
            aria-label={PHASE_LABEL[script.phase]}
            className="space-y-1.5"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-text-primary">
                {PHASE_LABEL[script.phase]}
              </span>
              <Badge variant="secondary" size="sm">
                {script.duration} ms
              </Badge>
              {script.tests.length > 0 && (
                <Badge variant={failed > 0 ? "error" : "success"} size="sm">
                  {script.tests.length - failed}/{script.tests.length} tests
                  passed
                </Badge>
              )}
            </div>
            {script.error !== undefined && (
              <p className="font-mono text-xs text-status-error">
                {script.error}
              </p>
            )}
            {script.tests.length > 0 && (
              <ul className="space-y-0.5">
                {script.tests.map((test, index) => (
                  <li
                    key={`${test.name}-${index}`}
                    className="flex items-start gap-1.5 text-xs"
                  >
                    {test.passed ? (
                      <Check
                        className="mt-0.5 h-3 w-3 shrink-0 text-status-success"
                        aria-label="passed"
                      />
                    ) : (
                      <X
                        className="mt-0.5 h-3 w-3 shrink-0 text-status-error"
                        aria-label="failed"
                      />
                    )}
                    <span className="text-text-primary">{test.name}</span>
                    {test.error !== undefined && (
                      <span className="font-mono text-text-secondary">
                        {test.error}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {script.logs.length > 0 && (
              <pre className="whitespace-pre-wrap break-all rounded-(--aw-radius-sm) bg-surface-raised p-2 font-mono text-2xs text-text-secondary">
                {script.logs.join("\n")}
              </pre>
            )}
          </section>
        );
      })}
    </div>
  );
}
