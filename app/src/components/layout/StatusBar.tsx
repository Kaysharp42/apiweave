import { useFooterStatus } from "../../hooks/useFooterStatus";
import { useWorkspaceTabs } from "../../hooks/useWorkspaceTabs";
import { StatusBarGeometry } from "../../constants/CanvasChrome";
import type {
  FooterRunPhase,
  FooterStatus,
  StatusBarProps,
  TabSaveState,
} from "../../types";

/** The status token each run phase paints; the dot follows it. */
const RUN_COLOR: Readonly<Record<FooterRunPhase, string>> = {
  running: "text-status-running",
  completed: "text-status-success",
  failed: "text-status-error",
  cancelled: "text-status-warning",
  interrupted: "text-status-warning",
};

/**
 * Precedence: a refusal outranks a save in flight, which outranks the dirty
 * flag it would otherwise read. "Saving…" and "Save failed" are both about a
 * save that is already happening or has already been refused.
 */
function saveIndicator(
  saveState: TabSaveState | undefined,
  dirty: boolean,
): { readonly dot: string; readonly text: string } {
  if (saveState === "failed") {
    return { dot: "bg-status-error", text: "Save failed" };
  }
  if (saveState === "saving") {
    return {
      dot: "bg-text-muted animate-pulse motion-reduce:animate-none",
      text: "Saving…",
    };
  }
  return dirty
    ? { dot: "bg-status-warning", text: "Unsaved changes" }
    : { dot: "bg-status-success", text: "Saved" };
}

function RunSegment({
  run,
  showSave,
}: {
  readonly run: FooterStatus;
  readonly showSave: boolean;
}) {
  const color =
    run.phase !== "running" && run.phase !== "failed" && run.leftOutSteps > 0
      ? "text-status-warning"
      : RUN_COLOR[run.phase];
  return (
    <>
      <span className={`flex items-center gap-1.5 ${color}`}>
        <span
          aria-hidden="true"
          className={[
            "h-1.5 w-1.5 rounded-full bg-current",
            run.phase === "running"
              ? "animate-pulse motion-reduce:animate-none"
              : "",
          ]
            .filter(Boolean)
            .join(" ")}
        />
        <span className="tabular-nums">{run.label}</span>
      </span>
      {showSave && <span aria-hidden="true" className="h-3 w-px bg-border" />}
    </>
  );
}

function SaveSegment({
  saveState,
  dirty,
}: {
  readonly saveState: TabSaveState | undefined;
  readonly dirty: boolean;
}) {
  const save = saveIndicator(saveState, dirty);
  return (
    <span className="flex items-center gap-1.5">
      <span
        aria-hidden="true"
        className={["h-1.5 w-1.5 rounded-full", save.dot].join(" ")}
      />
      <span>{save.text}</span>
    </span>
  );
}

/**
 * The floating status bar: the active tab's run state and, while the canvas is
 * in front, its save state. Bottom centre of the main column, at the same inset
 * on every route.
 *
 * Display-only, by design. The save model is the 700ms autosave plus the
 * toolbar's Save and Ctrl+S; this bar reports, and has no control that could
 * stage, apply or save anything. It reads the same two sources of truth as the
 * rest of the chrome — `RunStatusStore` for the run, and the tab's `isDirty`
 * and `saveState` for the draft — rather than keeping state of its own.
 *
 * A page route covers the canvas but not the tab, so the save state and a
 * finished run's outcome describe something the user cannot see: there the
 * bar shows only a run still in progress, named, and is absent otherwise.
 *
 * `pointer-events-none`: it floats over the canvas and must never take a drag,
 * a selection or a pan from underneath. It also sits at `z-20`, under the
 * tutorial companion and the canvas toolbar, so a lesson's instructions or the
 * run controls always win where they overlap.
 */
export function StatusBar({ canvasVisible }: StatusBarProps) {
  const run = useFooterStatus(canvasVisible);
  const { activeTab } = useWorkspaceTabs();

  const showSave = canvasVisible && activeTab !== undefined;
  if (run === null && !showSave) return null;

  return (
    <div
      style={{
        bottom: StatusBarGeometry.bottom,
        height: StatusBarGeometry.height,
      }}
      className="pointer-events-none absolute left-1/2 z-20 flex -translate-x-1/2 items-center whitespace-nowrap rounded-(--aw-radius-lg) bg-surface-float px-3 text-xs text-text-secondary shadow-float"
    >
      {/* Only the run is a live region. The save state flips on every edit
          and back ~700ms later; announcing it would talk over the user's
          typing, and the tab's dirty dot already carries it. The region is
          always mounted so the first run is announced too. */}
      <span
        role="status"
        aria-atomic="true"
        // Empty while there is no run, so it must not take a flex gap: the
        // spacing lives on the run segment and only when the save state follows.
        className={
          run === null
            ? undefined
            : `flex items-center gap-2.5${showSave ? " mr-2.5" : ""}`
        }
      >
        {run !== null && <RunSegment run={run} showSave={showSave} />}
      </span>

      {showSave && (
        <SaveSegment
          saveState={activeTab?.saveState}
          dirty={activeTab?.isDirty ?? false}
        />
      )}
    </div>
  );
}
