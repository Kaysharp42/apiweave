import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import type { FilmTimeline } from "../types/FilmTimeline";
import type { UseFilmPlayerResult } from "../types/UseFilmPlayerResult";
import type { UseFilmStepsResult } from "../types/UseFilmStepsResult";
import { sceneIndexAt } from "../utils/filmTimeline";

/** This early in a scene, back means the one before; later, this one again. */
const RESTART_AFTER_MS = 700;

/** Moves a playing film by scene, with the buttons or the keyboard. */
export function useFilmSteps(timeline: FilmTimeline, { timeMs, seek, toggle, pause }: UseFilmPlayerResult): UseFilmStepsResult {
  const sceneIndex = sceneIndexAt(timeline, timeMs);
  const scene = timeline.scenes[sceneIndex]!;

  const keptStepRef = useRef<number | null>(null);
  useEffect(() => {
    const kept = keptStepRef.current;
    keptStepRef.current = null;
    if (kept === null) return;
    seek(timeline.scenes.find((candidate) => candidate.steps.includes(kept))?.startMs ?? 0);
  }, [timeline, seek]);
  const keepStep = () => {
    keptStepRef.current = scene.steps[0] ?? null;
  };

  const previous = () => {
    const back = timeMs - scene.startMs < RESTART_AFTER_MS ? sceneIndex - 1 : sceneIndex;
    seek(timeline.scenes[Math.max(0, back)]!.startMs);
  };
  const next = () => seek(timeline.scenes[sceneIndex + 1]?.startMs ?? timeline.totalMs);

  // Kept until the timeline has a scene of the step's own: one inside a chapter has none yet.
  const [wanted, setWanted] = useState<number | null>(null);
  useEffect(() => {
    const shown = timeline.scenes.find((candidate) => candidate.kind === "step" && candidate.steps[0] === wanted);
    if (shown === undefined) return;
    // Its last moment, when it has said all it says.
    seek(shown.startMs + shown.lengthMs - 1);
    setWanted(null);
  }, [wanted, timeline, seek]);

  const playRef = useRef<HTMLSpanElement | null>(null);
  const showStep = (step: number) => {
    pause();
    setWanted(step);
    // Whatever asked may go away with its scene, and the focus must not go with it.
    playRef.current?.querySelector("button")?.focus();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    // The slider moves on arrows, and a button presses on space, by themselves.
    if (event.key === " " && target.closest("button, input[type=checkbox]") === null) toggle();
    else if (event.key === "ArrowLeft" && target.closest("input[type=range]") === null) previous();
    else if (event.key === "ArrowRight" && target.closest("input[type=range]") === null) next();
    else return;
    event.preventDefault();
  };

  return { scene, sceneIndex, previous, next, keepStep, showStep, playRef, handleKeyDown };
}
