import { useEffect, useId, useRef } from "react";
import type { ScheduleSecretUse } from "@shared/types/ScheduleSecretUse";
import { Button } from "../atoms/Button";
import { Spinner } from "../atoms/Spinner";
import { Notice } from "./Notice";

interface ScheduleSecretListProps {
  readonly reading: boolean;
  readonly uses: readonly ScheduleSecretUse[] | null;
  readonly error: string | null;
  readonly readAgain: () => void;
  readonly environmentMissing: boolean;
  readonly hasEnvironment: boolean;
}

const SECTION_HEADING = "mb-2 text-xs font-semibold text-text-secondary";

/** What a scheduled run would send, in each of its reading, failed, empty and filled states. */
export function ScheduleSecretList({
  reading,
  uses,
  error,
  readAgain,
  environmentMissing,
  hasEnvironment,
}: ScheduleSecretListProps) {
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const focusHeading = useRef(false);

  useEffect(() => {
    if (reading || !focusHeading.current) return;
    focusHeading.current = false;
    headingRef.current?.focus({ preventScroll: true });
  }, [reading]);

  const retry = () => {
    focusHeading.current = true;
    readAgain();
  };

  const heading = (
    <h3 ref={headingRef} id={headingId} tabIndex={-1} className={SECTION_HEADING}>
      Secrets sent while nobody is here
    </h3>
  );

  if (environmentMissing) {
    return (
      <section aria-labelledby={headingId}>
        {heading}
        <Notice tone="warning">
          This environment was deleted. Choose another one.
        </Notice>
      </section>
    );
  }

  return (
    <section aria-labelledby={headingId}>
      {heading}
      {reading ? (
        <p
          role="status"
          className="flex items-center gap-2 text-body text-text-secondary"
        >
          <Spinner size="sm" />
          Reading what this project sends…
        </p>
      ) : error !== null ? (
        <Notice
          tone="error"
          action={
            <Button variant="secondary" size="sm" onClick={retry}>
              Try again
            </Button>
          }
        >
          {error}
        </Notice>
      ) : !uses?.length ? (
        <>
          <p className="text-body text-text-secondary">
            {hasEnvironment
              ? "With this environment, these workflows send no secrets."
              : "Without an environment, these workflows send no secrets."}
          </p>
          <p className="mt-2 text-xs text-text-secondary">
            If this changes, the run is refused until you save the schedule again.
          </p>
        </>
      ) : (
        <>
          <ul className="space-y-2">
            {uses?.map((use) => (
              <li
                key={use.workflowId}
                className="rounded-(--aw-radius-md) border border-border px-3 py-2"
              >
                <p className="text-body font-medium text-text-primary wrap-anywhere">
                  {use.workflowName}
                </p>
                <p className="text-xs text-text-secondary wrap-anywhere">
                  {use.secretNames.join(", ")}
                </p>
                <p className="text-xs text-text-secondary wrap-anywhere">
                  {use.destinations.length === 0
                    ? "to no destination"
                    : `to ${use.destinations.join(", ")}`}
                </p>
                {use.runsScripts && (
                  <p className="text-xs text-text-secondary">
                    Its scripts can read these secrets.
                  </p>
                )}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-text-secondary">
            Saving allows exactly this. If it changes, the run is refused until you
            save the schedule again.
          </p>
        </>
      )}
    </section>
  );
}
