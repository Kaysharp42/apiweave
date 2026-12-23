import type { RefObject } from "react";
import type { TutorialCompanionProps } from "./TutorialCompanionProps";

/** What the companion's footer needs: where the user is in the lesson, and what its buttons do. */
export interface TutorialCompanionFooterProps
  extends Pick<
    TutorialCompanionProps,
    | "isLessonComplete"
    | "stepIndex"
    | "onPreviousStep"
    | "onNextStep"
    | "onOpenLesson"
    | "onMarkComplete"
    | "onNextLesson"
    | "onReturnToWorkspace"
  > {
  isFirstStep: boolean;
  isLastStep: boolean;
  stepCount: number;
  stepTitle: string;
  previousButtonRef: RefObject<HTMLButtonElement | null>;
  nextButtonRef: RefObject<HTMLButtonElement | null>;
}
