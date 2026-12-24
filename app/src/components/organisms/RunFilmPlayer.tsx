import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { Crosshair, Download, Pause, Play, SkipBack, SkipForward } from "lucide-react";
import type { RunFilm } from "@shared/types/RunFilm";
import { useFilmExport } from "../../hooks/useFilmExport";
import { useFilmPages } from "../../hooks/useFilmPages";
import { useFilmPlayer } from "../../hooks/useFilmPlayer";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import type { FilmScene } from "../../types/FilmScene";
import type { RunFilmPlayerProps } from "../../types/RunFilmPlayerProps";
import type { SegmentedOption } from "../../types";
import { loadFilmFonts, readFilmStyle } from "../../utils/filmStyle";
import { chapterName, pictureStep } from "../../utils/filmScene";
import { buildFilmTimeline, isGroupable, sceneIndexAt } from "../../utils/filmTimeline";
import { Button } from "../atoms/Button";
import { IconButton } from "../atoms/IconButton";
import { Toggle } from "../atoms/Toggle";
import { FilmCanvas } from "../molecules/FilmCanvas";
import { FilmScrubber } from "../molecules/FilmScrubber";
import { Notice } from "../molecules/Notice";
import { Segmented } from "../molecules/Segmented";

const SPEEDS: readonly SegmentedOption<string>[] = [
  { value: "0.5", label: "0.5×" },
  { value: "1", label: "1×" },
  { value: "2", label: "2×" },
  { value: "4", label: "4×" },
];

function clock(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function sceneLabel(film: RunFilm, scene: FilmScene): string {
  if (scene.kind === "opening") return `${film.title}, opening`;
  if (scene.kind === "closing") return `${film.title}, result: ${film.status}`;
  const step = film.steps[scene.steps.at(-1)!]!;
  if (scene.kind === "chapter") return `${chapterName(film, step)}: ${scene.steps.length} steps passed`;
  if (film.project !== null) return `${film.parts[step.part]!.name}: ${step.note === null ? step.caption : `${step.caption}. ${step.note}`}`;
  return step.note === null ? step.caption : `${step.caption}. ${step.note}`;
}

/** The step a scene is about: on the closing card, the first that failed. */
function sceneStep(film: RunFilm, scene: FilmScene): number {
  return scene.kind === "closing" ? film.steps.findIndex((step) => step.outcome === "failed") : (scene.steps[0] ?? -1);
}

const NOTHING: NonNullable<RunFilmPlayerProps["leftOut"]> = [];
/** How many browser pages are held: the one before, the current one, and those after it, loaded ahead. */
const HELD_PAGES = 4;

/** Plays a run film: the picture, where it is, and what moves it. Starts as it opens. */
export function RunFilmPlayer({ film, leftOut = NOTHING, workspaceId, onShowStep }: RunFilmPlayerProps) {
  const [everyStep, setEveryStep] = useState(false);
  const [fontsLoaded, setFontsLoaded] = useState(false);
  const still = useMediaQuery("(prefers-reduced-motion: reduce)");
  const timeline = useMemo(() => buildFilmTimeline(film, everyStep), [film, everyStep]);
  const player = useFilmPlayer(timeline.totalMs);
  const { timeMs, seek } = player;

  const sceneIndex = sceneIndexAt(timeline, timeMs);
  const scene = timeline.scenes[sceneIndex]!;
  const label = sceneLabel(film, scene);
  const step = film.steps[sceneStep(film, scene)];

  const pictured = useMemo(() => {
    const near = timeline.scenes.slice(Math.max(0, sceneIndex - 1));
    return near.flatMap((candidate) => pictureStep(film, candidate) ?? []).slice(0, HELD_PAGES);
  }, [film, timeline, sceneIndex]);
  const pages = useFilmPages(pictured, workspaceId);
  // `fontsLoaded` redraws the frame: a canvas does not when a font arrives.
  const scenery = useMemo(() => ({ film, leftOut, timeline, style: readFilmStyle(), still }), [film, leftOut, timeline, still, fontsLoaded]);
  const picture = useMemo(() => ({ ...scenery, pages }), [scenery, pages]);
  const saving = useFilmExport(scenery, workspaceId);

  const playRef = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    playRef.current?.querySelector("button")?.focus();
    void loadFilmFonts().then(() => setFontsLoaded(true));
  }, []);

  // Turning grouping on or off changes every time; the step on screen stays.
  const keptStepRef = useRef<number | null>(null);
  useEffect(() => {
    const kept = keptStepRef.current;
    keptStepRef.current = null;
    if (kept === null) return;
    seek(timeline.scenes.find((candidate) => candidate.steps.includes(kept))?.startMs ?? 0);
  }, [timeline, seek]);

  const previous = () => {
    // Early in a scene, back means the one before; later, this one again.
    const back = timeMs - scene.startMs < 700 ? sceneIndex - 1 : sceneIndex;
    seek(timeline.scenes[Math.max(0, back)]!.startMs);
  };
  const next = () => seek(timeline.scenes[sceneIndex + 1]?.startMs ?? timeline.totalMs);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    // The slider moves on arrows, and a button presses on space, by themselves.
    if (event.key === " " && target.closest("button, input[type=checkbox]") === null) player.toggle();
    else if (event.key === "ArrowLeft" && target.closest("input[type=range]") === null) previous();
    else if (event.key === "ArrowRight" && target.closest("input[type=range]") === null) next();
    else return;
    event.preventDefault();
  };

  return (
    <div onKeyDown={handleKeyDown} className="space-y-3 p-4">
      <FilmCanvas picture={picture} timeMs={timeMs} label={label} />
      <FilmScrubber film={film} timeline={timeline} timeMs={timeMs} label={label} onSeek={seek} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center gap-1">
          <IconButton onClick={previous} tooltip="Previous step (←)" aria-label="Previous step">
            <SkipBack className="h-4 w-4" />
          </IconButton>
          <span ref={playRef} className="contents">
            <IconButton onClick={player.toggle} variant="primary" tooltip={player.playing ? "Pause (space)" : "Play (space)"} aria-label={player.playing ? "Pause" : "Play"}>
              {player.playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            </IconButton>
          </span>
          <IconButton onClick={next} tooltip="Next step (→)" aria-label="Next step">
            <SkipForward className="h-4 w-4" />
          </IconButton>
        </div>
        <span className="text-xs text-text-secondary tabular-nums">
          {clock(timeMs)} / {clock(timeline.totalMs)}
        </span>
        <Segmented options={SPEEDS} value={String(player.speed)} onChange={(value) => player.setSpeed(Number(value))} ariaLabel="Speed" size="sm" />
        {isGroupable(film) && (
          <Toggle
            label="Every step"
            checked={everyStep}
            onChange={() => {
              keptStepRef.current = scene.steps[0] ?? null;
              setEveryStep(!everyStep);
            }}
          />
        )}
        <div className="ml-auto flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            icon={<Crosshair className="h-3.5 w-3.5" />}
            disabled={step === undefined}
            onClick={() => step !== undefined && onShowStep(film.parts[step.part]!, step.nodeId)}
          >
            Show on canvas
          </Button>
          {/* One button in one place, so focus survives the switch. */}
          <Button
            variant="secondary"
            size="sm"
            icon={saving.progress === null ? <Download className="h-3.5 w-3.5" /> : undefined}
            onClick={saving.progress === null ? saving.save : saving.cancel}
          >
            {saving.progress === null ? "Save video" : `Cancel saving (${Math.round(saving.progress * 100)}%)`}
          </Button>
        </div>
      </div>
      {saving.error !== null && <Notice tone="error">{saving.error}</Notice>}
      <p className="text-xs text-text-secondary">
        Watch the video before you share it: page screenshots, paths and checked values can show private data.
      </p>
    </div>
  );
}
