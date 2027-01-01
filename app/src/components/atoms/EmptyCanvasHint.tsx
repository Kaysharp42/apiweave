import type { EmptyCanvasHintProps } from "../../types/EmptyCanvasHintProps";

/**
 * What to do with an empty canvas. Two details matter more than the copy:
 *
 * - `pointer-events-none`, so it can never eat a right-click or a box-select.
 *   A hint that swallows canvas gestures arrives as a bug report about a dead
 *   canvas, which is worse than showing no hint at all.
 * - It is rendered off the live node count rather than a persisted "seen" flag,
 *   so it comes back on any workflow someone empties instead of only on the
 *   very first run.
 */
export function EmptyCanvasHint({ firstStep = false }: EmptyCanvasHintProps) {
  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex select-none items-end justify-center pb-24">
      <div className="max-w-sm px-6 text-center">
        <p className="text-body font-medium text-text-secondary">
          {firstStep ? "Add your first step" : "Nothing here yet"}
        </p>
        {firstStep && (
          <p className="mt-1.5 text-xs leading-relaxed text-text-secondary">
            Click <span className="font-medium">+</span> between Start and End. Choose a step to connect it to both.
          </p>
        )}
        <p className={`mt-1.5 leading-relaxed ${firstStep ? "text-2xs text-text-muted" : "text-xs text-text-secondary"}`}>
          {firstStep ? "Or drag one in from" : "Drag a node in from"}{" "}
          <span className="font-medium">Add nodes</span>, or bring a whole project across with{" "}
          <span className="font-medium">Import</span>.
        </p>
      </div>
    </div>
  );
}
