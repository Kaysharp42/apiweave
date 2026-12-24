import type { RunFilm } from "@shared/types/RunFilm";

/** The player inside the Watch dialog. */
export interface RunFilmPlayerProps {
  readonly film: RunFilm;
  readonly workspaceId: string;
  readonly onShowStep: (nodeId: string) => void;
}
