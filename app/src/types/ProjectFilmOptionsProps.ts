import type { RunFilmPart } from "@shared/types/RunFilmPart";

/** What a project run's video is called and which workflows it shows. */
export interface ProjectFilmOptionsProps {
  readonly project: string;
  readonly title: string;
  readonly onTitleChange: (title: string) => void;
  readonly parts: readonly RunFilmPart[];
  /** The places in `parts` of the workflows shown; never empty. */
  readonly kept: ReadonlySet<number>;
  readonly onKeptChange: (kept: ReadonlySet<number>) => void;
}
