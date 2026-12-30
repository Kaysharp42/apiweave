import { Notice } from "./Notice";

/**
 * That a run waits for a person's answer, in the host's words. With `announce`
 * a screen reader says the words when they come: the region is there before
 * they are. Only one place on screen announces.
 */
export function RunWaitingLine({
  waitingFor,
  announce = false,
  className = "",
}: {
  /** The host's words, which may be empty; null when the run does not wait. */
  readonly waitingFor: string | null;
  readonly announce?: boolean;
  readonly className?: string;
}) {
  return (
    <div role={announce ? "status" : undefined} className={className}>
      {waitingFor !== null && (
        <Notice tone="warning">
          <span className="wrap-anywhere">
            {waitingFor === "" ? "Waiting for an answer" : `Waiting: ${waitingFor}`}
          </span>
        </Notice>
      )}
    </div>
  );
}
