import type { KeyboardEvent } from "react";
import type { FilmScene } from "./FilmScene";

/** Where a film is, scene by scene, and what moves it by one. */
export interface UseFilmStepsResult {
  readonly scene: FilmScene;
  readonly sceneIndex: number;
  readonly previous: () => void;
  readonly next: () => void;
  /** Call before a change to the timeline: the step on screen stays on screen after it. */
  readonly keepStep: () => void;
  /** Goes to a step's own scene, fully told; for a step inside a chapter, once every step has one. */
  readonly showStep: (step: number) => void;
  /** Space plays and pauses; the arrows move by scene. */
  readonly handleKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}
