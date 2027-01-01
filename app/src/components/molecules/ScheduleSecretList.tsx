import { Fragment, useEffect, useId, useRef } from "react";
import type { ScheduleSecretUse } from "@shared/types/ScheduleSecretUse";
import type { ProjectSchedule } from "@shared/types/ProjectSchedule";
import { Button } from "../atoms/Button";
import { Spinner } from "../atoms/Spinner";
import { addedSince } from "../../utils/scheduleText";
import { Notice } from "./Notice";

interface ScheduleSecretListProps {
  readonly reading: boolean;
  readonly uses: readonly ScheduleSecretUse[] | null;
  readonly error: string | null;
  readonly readAgain: () => void;
  readonly environmentMissing: boolean;
  readonly hasEnvironment: boolean;
  readonly allowed?: ProjectSchedule["allowed"] | undefined;
}

const SECTION_HEADING = "mb-2 text-xs font-semibold text-text-secondary";

type Added = ReturnType<typeof addedSince>;

function hasNew(added: Added | null): boolean {
  return (
    added !== null &&
    (added.workflow ||
      added.secretNames.length > 0 ||
      added.destinations.length > 0 ||
      added.scripts)
  );
}

function markedRows(
  uses: readonly ScheduleSecretUse[],
  allowed: ProjectSchedule["allowed"] | undefined,
) {
  const rows = uses.map((use) => ({
    use,
    added: allowed === undefined ? null : addedSince(allowed, use),
  }));
  const anyNew = rows.some((row) => hasNew(row.added));
  const sorted = anyNew
    ? [...rows].sort((a, b) => Number(hasNew(b.added)) - Number(hasNew(a.added)))
    : rows;
  return { rows: sorted, anyNew };
}

/** What a scheduled run would send, in each of its reading, failed, empty and filled states. */
export function ScheduleSecretList({
  reading,
  uses,
  error,
  readAgain,
  environmentMissing,
  hasEnvironment,
  allowed,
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

  const { rows, anyNew } = markedRows(uses ?? [], allowed);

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
          {anyNew && (
            <p className="mb-2 text-xs text-text-secondary">New since the last save is marked.</p>
          )}
          <ul className="space-y-2">
            {rows.map(({ use, added }) => (
              <li
                key={use.workflowId}
                className="rounded-(--aw-radius-md) border border-border px-3 py-2"
              >
                <p className="text-body font-medium text-text-primary wrap-anywhere">
                  {use.workflowName}
                  {added?.workflow && (
                    <>
                      {" "}
                      <span className="text-2xs font-semibold text-status-info">New</span>
                    </>
                  )}
                </p>
                <p className="text-xs text-text-secondary wrap-anywhere">
                  {use.secretNames.map((name, index) => (
                    <Fragment key={name}>
                      {index > 0 && ", "}
                      {added?.secretNames.includes(name) && (
                        <span className="font-semibold text-status-info">New </span>
                      )}
                      {name}
                    </Fragment>
                  ))}
                </p>
                <p className="text-xs text-text-secondary wrap-anywhere">
                  {use.destinations.length === 0 ? (
                    "to no destination"
                  ) : (
                    <>
                      to{" "}
                      {use.destinations.map((destination, index) => (
                        <Fragment key={destination}>
                          {index > 0 && ", "}
                          {added?.destinations.includes(destination) && (
                            <span className="font-semibold text-status-info">New </span>
                          )}
                          {destination}
                        </Fragment>
                      ))}
                    </>
                  )}
                </p>
                {use.runsScripts && (
                  <p className="text-xs text-text-secondary">
                    {added?.scripts
                      ? "New: its scripts can read these secrets."
                      : "Its scripts can read these secrets."}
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
