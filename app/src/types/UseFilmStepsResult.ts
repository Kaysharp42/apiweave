import type { KeyboardEvent, RefObject } from "react";
import type { FilmScene } from "./FilmScene";

/** Where a film is, scene by scene, and what moves it by one. */
export interface UseFilmStepsResult {
  readonly scene: FilmScene;
  readonly sceneIndex: number;
  readonly previous: () => void;
  readonly next: () => void;
  /** Call before a change to the timeline: the step on screen stays on screen after it. */
  readonly keepStep: () => void;
  /** Stops on a step's own scene, fully told; for a step inside a chapter, once every step has one. */
  readonly showStep: (step: number) => void;
  /** Goes around the play button, which takes the focus when a step is shown. */
  readonly playRef: RefObject<HTMLSpanElement | null>;
  /** Space plays and pauses; the arrows move by scene. */
  readonly handleKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}
