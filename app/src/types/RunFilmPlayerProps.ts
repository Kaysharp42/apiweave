import type { RunFilm } from "@shared/types/RunFilm";
import type { RunFilmPart } from "@shared/types/RunFilmPart";

/** The player inside the Watch dialog. */
export interface RunFilmPlayerProps {
  readonly film: RunFilm;
  /** A project run's workflows that are not in `film` by choice. */
  readonly leftOut?: readonly RunFilmPart[];
  readonly workspaceId: string;
  readonly onShowStep: (part: RunFilmPart, nodeId: string) => void;
}
