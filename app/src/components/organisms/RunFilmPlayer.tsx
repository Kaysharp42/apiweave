import { useEffect, useMemo, useRef, useState } from "react";
import { Crosshair } from "lucide-react";
import type { RunFilm } from "@shared/types/RunFilm";
import type { RunFilmStep } from "@shared/types/RunFilmStep";
import { useFilmExport } from "../../hooks/useFilmExport";
import { useFilmPages } from "../../hooks/useFilmPages";
import { useFilmPlayer } from "../../hooks/useFilmPlayer";
import { useFilmSteps } from "../../hooks/useFilmSteps";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import type { FilmScene } from "../../types/FilmScene";
import type { RunFilmPlayerProps } from "../../types/RunFilmPlayerProps";
import { FILM_STYLE, loadFilmFonts } from "../../utils/filmStyle";
import { pictureStep } from "../../utils/filmScene";
import { buildFilmTimeline, isGroupable } from "../../utils/filmTimeline";
import { Button } from "../atoms/Button";
import { Toggle } from "../atoms/Toggle";
import { FilmCanvas } from "../molecules/FilmCanvas";
import { FilmScrubber } from "../molecules/FilmScrubber";
import { FilmTransport } from "../molecules/FilmTransport";
import { Notice } from "../molecules/Notice";
import { SaveFilmButton } from "../molecules/SaveFilmButton";

function sceneLabel(film: RunFilm, scene: FilmScene): string {
  if (scene.kind === "opening") return `${film.title}, opening`;
  if (scene.kind === "closing") return `${film.title}, result: ${film.status}`;
  const step = film.steps[scene.steps.at(-1)!]!;
  if (scene.kind === "chapter") return `${film.parts[step.part]!.name}: ${scene.steps.length} steps passed`;
  if (film.project !== null) return `${film.parts[step.part]!.name}: ${step.note === null ? step.caption : `${step.caption}. ${step.note}`}`;
  return step.note === null ? step.caption : `${step.caption}. ${step.note}`;
}

/** The step a scene is about: on the closing card, the first that failed. */
function sceneStep(film: RunFilm, scene: FilmScene): number {
  return scene.kind === "closing" ? film.steps.findIndex((step) => step.outcome === "failed") : (scene.steps[0] ?? -1);
}

/** The other step whose response a failed check of `step` read, as an index into the film's steps; -1 for none. */
function readStep(film: RunFilm, step: RunFilmStep | undefined): number {
  const source = step?.checks.find((check) => check.outcome === "failed" && check.sourceStepId !== undefined)?.sourceStepId;
  return source === step?.id ? -1 : film.steps.findIndex((candidate) => candidate.id === source);
}

const NOTHING: NonNullable<RunFilmPlayerProps["leftOut"]> = [];
/** How many browser pages are held: the one before, the current one, and those after it, loaded ahead. */
const HELD_PAGES = 3;

/** Plays a run film: the picture, where it is, and what moves it. Starts as it opens. */
export function RunFilmPlayer({ film, leftOut = NOTHING, workspaceId, onShowStep }: RunFilmPlayerProps) {
  const [everyStep, setEveryStep] = useState(false);
  const [fontsLoaded, setFontsLoaded] = useState(false);
  const still = useMediaQuery("(prefers-reduced-motion: reduce)");
  const timeline = useMemo(() => buildFilmTimeline(film, everyStep), [film, everyStep]);
  const player = useFilmPlayer(timeline.totalMs);
  const { timeMs, seek } = player;
  const { scene, sceneIndex, previous, next, keepStep, showStep, handleKeyDown } = useFilmSteps(timeline, player);
  const playRef = useRef<HTMLSpanElement | null>(null);
  const label = sceneLabel(film, scene);
  const step = film.steps[sceneStep(film, scene)];
  const source = readStep(film, step);
  const goToSource = () => {
    player.pause();
    // A chapter only lists its steps: what was read is in the step's own scene.
    if (timeline.scenes.some((candidate) => candidate.kind === "chapter" && candidate.steps.includes(source))) setEveryStep(true);
    showStep(source);
    // The link goes away with its scene, and the focus must not go with it.
    playRef.current?.querySelector("button")?.focus();
  };

  const pictured = useMemo(() => {
    const near = timeline.scenes.slice(Math.max(0, sceneIndex - 1));
    return near.flatMap((candidate) => pictureStep(film, candidate) ?? []).slice(0, HELD_PAGES);
  }, [film, timeline, sceneIndex]);
  const pages = useFilmPages(pictured, workspaceId);
  // `fontsLoaded` redraws the frame: a canvas does not when a font arrives.
  const scenery = useMemo(() => ({ film, leftOut, timeline, style: FILM_STYLE, still }), [film, leftOut, timeline, still, fontsLoaded]);
  const picture = useMemo(() => ({ ...scenery, pages }), [scenery, pages]);
  const saving = useFilmExport(scenery, workspaceId);

  useEffect(() => {
    void loadFilmFonts().then(() => setFontsLoaded(true));
  }, []);

  return (
    <div onKeyDown={handleKeyDown} className="space-y-3 p-4">
      <FilmCanvas picture={picture} timeMs={timeMs} label={label} />
      <FilmScrubber film={film} timeline={timeline} timeMs={timeMs} label={label} onSeek={seek} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <FilmTransport player={player} totalMs={timeline.totalMs} onPrevious={previous} onNext={next} playRef={playRef} />
        {isGroupable(film) && (
          <Toggle
            label="Every step"
            checked={everyStep}
            onChange={() => {
              keepStep();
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
          <SaveFilmButton progress={saving.progress} save={saving.save} cancel={saving.cancel} />
        </div>
      </div>
      {saving.error !== null && <Notice tone="error">{saving.error}</Notice>}
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-xs">
        <p className="text-text-secondary">Watch the video before you share it: page screenshots, paths and checked values can show private data.</p>
        {source !== -1 && (
          <button
            type="button"
            onClick={goToSource}
            className="ml-auto cursor-pointer font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)"
          >
            Go to the step it read: {film.steps[source]!.name}
          </button>
        )}
      </div>
    </div>
  );
}
