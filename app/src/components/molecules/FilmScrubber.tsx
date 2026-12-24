import type { FilmScrubberProps } from "../../types/FilmScrubberProps";

/** A native slider over the film, with a mark where each step starts; a failed step's is tall and red. */
export function FilmScrubber({ film, timeline, timeMs, label, onSeek }: FilmScrubberProps) {
  return (
    <div className="relative">
      <input
        type="range"
        min={0}
        max={timeline.totalMs}
        step={100}
        value={timeMs}
        onChange={(event) => onSeek(Number(event.target.value))}
        aria-label="Position"
        aria-valuetext={label}
        className="block h-4 w-full cursor-pointer rounded-(--aw-radius-sm) accent-(--aw-primary) focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)"
      />
      {/* Inset by half the thumb: a native slider's thumb centre never reaches the edges. */}
      <div aria-hidden="true" className="relative mx-2 h-2">
        {timeline.scenes.map((scene) => {
          if (scene.steps.length === 0) return null;
          const failed = scene.steps.some((index) => film.steps[index]?.outcome === "failed");
          return (
            <span
              key={scene.startMs}
              className={`absolute top-0 -translate-x-1/2 ${failed ? "h-2 w-0.75 bg-status-error" : "h-1 w-px bg-text-muted"}`}
              style={{ left: `${(scene.startMs / timeline.totalMs) * 100}%` }}
            />
          );
        })}
      </div>
    </div>
  );
}
