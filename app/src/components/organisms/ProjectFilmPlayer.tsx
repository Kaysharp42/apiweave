import { useMemo, useState } from "react";
import type { RunFilmPlayerProps } from "../../types/RunFilmPlayerProps";
import { pickFilmParts } from "../../utils/pickFilmParts";
import { ProjectFilmOptions } from "../molecules/ProjectFilmOptions";
import { RunFilmPlayer } from "./RunFilmPlayer";

/** Plays a project run's film, under a title of its own and with the workflows someone picked. */
export function ProjectFilmPlayer({ film, workspaceId, onShowStep }: Omit<RunFilmPlayerProps, "leftOut">) {
  const [title, setTitle] = useState("");
  const [kept, setKept] = useState<ReadonlySet<number>>(() => new Set(film.parts.keys()));

  const shown = useMemo(() => ({ ...pickFilmParts(film, kept), title: title.trim() || film.title }), [film, kept, title]);
  const leftOut = useMemo(() => film.parts.filter((_, part) => !kept.has(part)), [film, kept]);

  return (
    <>
      <ProjectFilmOptions
        project={film.title}
        title={title}
        onTitleChange={setTitle}
        parts={film.parts}
        kept={kept}
        onKeptChange={setKept}
      />
      <RunFilmPlayer film={shown} leftOut={leftOut} workspaceId={workspaceId} onShowStep={onShowStep} />
    </>
  );
}
