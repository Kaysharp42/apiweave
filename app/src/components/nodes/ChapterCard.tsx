import { useState } from "react";
import { ChevronRight, Ungroup } from "lucide-react";
import { IconButton } from "../atoms/IconButton";
import { GROUP_TINTS } from "../../constants/GroupTints";
import { NODE_KIND_NAMES } from "../../constants/NodeKinds";
import { NODE_STATUS_STYLES } from "../../constants/NodeStatusStyles";
import { CARD_HEIGHT, CARD_WIDTH } from "../../utils/mapView";
import type { ChapterProgress } from "../../types/ChapterProgress";
import type { GroupTint } from "../../types/GroupTint";
import type { NodeStatus } from "../../types/NodeStatus";

interface ChapterCardProps {
  readonly name: string;
  readonly tint: GroupTint;
  readonly chapter: ChapterProgress;
  readonly selected: boolean;
  readonly onOpen: () => void;
  readonly onOpenFailed: (stepId: string) => void;
  readonly onRename: (name: string) => void;
  readonly onUngroup: () => void;
}

// What only the card adds to a step's status styles: the colour of its mark.
const MARK_FILL: Record<NodeStatus, string> = {
  idle: "bg-text-muted/50",
  running: "bg-status-running",
  success: "bg-status-success",
  error: "bg-status-error",
  warning: "bg-status-warning",
  skipped: "bg-text-muted/20",
};

/** Lines under the name. A failed card gives one to the step that failed. */
const LINES = 3;
/** Marks past this many are too thin to stand apart. */
const SPACED_MARKS = 60;

/** What the chapter calls, in at most `lines` lines: the last says how many are left out. */
function CallLines({ calls, lines }: Pick<ChapterProgress, "calls"> & { readonly lines: number }) {
  const shown = calls.slice(0, calls.length > lines ? lines - 1 : lines);
  return (
    <div className="aw-chapter-card__steps flex flex-col">
      {shown.map(({ name: call, target }) => (
        <div key={`${call} ${target}`} className="flex items-baseline justify-between gap-3">
          <span className={`truncate text-text-secondary ${target ? "max-w-1/2 shrink-0" : ""}`}>{call}</span>
          {target && (
            <span className="truncate font-mono text-2xs text-text-muted" title={target}>
              {target}
            </span>
          )}
        </div>
      ))}
      {calls.length > shown.length && (
        <div className="text-text-muted">+{calls.length - shown.length} more</div>
      )}
    </div>
  );
}

/** One mark for each step in the order they run: tall for a call, short for a check. */
function StepMarks({ steps }: Pick<ChapterProgress, "steps">) {
  return (
    <div
      aria-hidden="true"
      className={`flex h-2.5 items-end ${steps.length > SPACED_MARKS ? "" : "gap-0.5"}`}
    >
      {steps.map(({ status, isCall }, i) => (
        <span
          // Marks have no identity of their own: only their place.
          key={i}
          className={`min-w-0 max-w-6 flex-1 rounded-[1px] transition-colors duration-aw-fast ease-aw-standard motion-reduce:transition-none ${isCall ? "h-full" : "h-1"} ${MARK_FILL[status]}`}
        />
      ))}
    </div>
  );
}

function accessibleName(name: string, { total, status, failedStep }: ChapterProgress): string {
  const state = failedStep
    ? `, failed at ${failedStep.name}`
    : status === "running"
      ? ", running"
      : status === "success"
        ? ", passed"
        : "";
  return `${name}, ${total} ${total === 1 ? "step" : "steps"}${state}`;
}

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)";

/** A chapter folded into one card on the Map. */
export function ChapterCard({
  name,
  tint,
  chapter,
  selected,
  onOpen,
  onOpenFailed,
  onRename,
  onUngroup,
}: ChapterCardProps) {
  const [isRenaming, setIsRenaming] = useState(false);
  const look = NODE_STATUS_STYLES[chapter.status];
  const { failedStep, done, total, calls } = chapter;
  const hasRun = done > 0 || chapter.status !== "idle";

  const rename = (value: string): void => {
    setIsRenaming(false);
    const next = value.trim() || NODE_KIND_NAMES.group;
    // Renaming makes a found chapter the user's own, so leaving it as it was is not one.
    if (next !== name) onRename(next);
  };

  return (
    <div
      role="group"
      aria-label={accessibleName(name, chapter)}
      data-status={chapter.status}
      className={`aw-chapter-card nodrag nopan relative cursor-pointer rounded-node text-left ${selected ? "shadow-glow-select" : ""}`}
      style={{ width: CARD_WIDTH, height: CARD_HEIGHT }}
      onDoubleClick={onOpen}
      // Enter and Space on a control here are that control's, not the canvas's.
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") event.stopPropagation();
      }}
    >
      {look.glow && (
        <div
          key={chapter.status}
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 rounded-node ${look.glow} ${look.glowRest} ${look.glowMotion}`}
        />
      )}
      <div
        className={`relative flex h-full flex-col gap-1 overflow-hidden rounded-node border px-3 py-2 text-xs shadow-node-raised transition-colors duration-aw-fast ease-aw-standard motion-reduce:transition-none ${look.border} ${look.surface}`}
      >
        <div className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ background: GROUP_TINTS[tint] }}
          />
          <div className="min-w-0 flex-1">
            {isRenaming ? (
              <input
                autoFocus
                aria-label={`Rename ${name}`}
                className={`aw-chapter-card__name w-full border-0 bg-transparent p-0 font-semibold text-text-primary ${FOCUS}`}
                defaultValue={name}
                onBlur={(event) => rename(event.target.value)}
                onDoubleClick={(event) => event.stopPropagation()}
                onKeyDown={(event) => {
                  event.stopPropagation();
                  if (event.key === "Enter") event.currentTarget.blur();
                  if (event.key === "Escape") setIsRenaming(false);
                }}
              />
            ) : (
              <button
                type="button"
                className={`aw-chapter-card__name block max-w-full cursor-text border-0 bg-transparent p-0 text-left font-semibold text-text-primary ${FOCUS}`}
                title={name}
                aria-label={`Chapter ${name}, double-click to rename`}
                // A click selects the card; one from the keyboard has no other use.
                onClick={(event) => {
                  if (event.detail === 0) setIsRenaming(true);
                }}
                onDoubleClick={(event) => {
                  event.stopPropagation();
                  setIsRenaming(true);
                }}
              >
                <span className="block truncate">{name}</span>
              </button>
            )}
          </div>
          {look.icon && <look.icon className={`h-4 w-4 shrink-0 ${look.iconClass}`} aria-hidden="true" />}
          <span className="aw-chapter-card__count shrink-0 tabular-nums text-text-secondary">
            {hasRun ? `${done} of ${total}` : total}
          </span>
          <span className="flex shrink-0 items-center" onDoubleClick={(event) => event.stopPropagation()}>
            {selected && (
              <IconButton size="xs" tooltip="Ungroup" aria-label={`Ungroup ${name}`} onClick={onUngroup}>
                <Ungroup className="h-3 w-3" />
              </IconButton>
            )}
            <IconButton size="xs" aria-label={`Open ${name}`} title="Open" onClick={onOpen}>
              <ChevronRight className="h-4 w-4" />
            </IconButton>
          </span>
        </div>

        <CallLines calls={calls} lines={failedStep ? LINES - 1 : LINES} />

        <div className="mt-auto flex flex-col gap-1 pb-1">
          {failedStep && (
            <button
              type="button"
              className={`max-w-full cursor-pointer self-start truncate border-0 bg-transparent p-0 text-left text-status-error hover:underline ${FOCUS}`}
              aria-label={`Show failed step ${failedStep.name}`}
              onClick={() => onOpenFailed(failedStep.id)}
              onDoubleClick={(event) => event.stopPropagation()}
            >
              {failedStep.name}
            </button>
          )}
          <StepMarks steps={chapter.steps} />
        </div>
      </div>
    </div>
  );
}
