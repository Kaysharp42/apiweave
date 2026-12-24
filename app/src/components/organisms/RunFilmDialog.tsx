import { useEffect, useState } from "react";
import type { RunFilm } from "@shared/types/RunFilm";
import { useScopeContext } from "../../hooks/useScopeContext";
import type { RunFilmDialogProps } from "../../types/RunFilmDialogProps";
import { apiweave, IpcError } from "../../utils/apiweaveClient";
import { Spinner } from "../atoms/Spinner";
import { Modal } from "../molecules/Modal";
import { Notice } from "../molecules/Notice";
import { ProjectFilmPlayer } from "./ProjectFilmPlayer";
import { RunFilmPlayer } from "./RunFilmPlayer";

/** Watch a finished run, or a whole finished project run: what was sent, what was checked and what failed, at a speed a person can follow. */
export function RunFilmDialog({ source, onClose, onShowStep }: RunFilmDialogProps) {
  const { workspaceId } = useScopeContext();
  const [film, setFilm] = useState<RunFilm | null>(null);
  const [error, setError] = useState<string | null>(null);

  const id = source?.id ?? null;
  const isProject = source?.kind === "project";
  useEffect(() => {
    if (id === null || !workspaceId) return;
    let cancelled = false;
    setFilm(null);
    setError(null);
    (isProject ? apiweave.projects.runFilm(workspaceId, id) : apiweave.runs.film(workspaceId, id))
      .then((loaded) => {
        if (!cancelled) setFilm(loaded);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof IpcError ? cause.message : "The video could not be made.");
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId, id, isProject]);

  const watch = isProject ? "Watch project run" : "Watch run";
  const Player = isProject ? ProjectFilmPlayer : RunFilmPlayer;

  return (
    <Modal isOpen={source !== null} onClose={onClose} title={film === null ? watch : `${watch}: ${film.title}`} size="xl">
      {error !== null ? (
        <div className="p-4">
          <Notice tone="error">{error}</Notice>
        </div>
      ) : film === null || !workspaceId ? (
        <div className="flex items-center justify-center py-24">
          <Spinner size="lg" />
        </div>
      ) : (
        <Player
          key={film.id}
          film={film}
          workspaceId={workspaceId}
          onShowStep={(part, nodeId) => {
            if (part.runId !== null) onShowStep(part.workflowId, part.runId, nodeId);
          }}
        />
      )}
    </Modal>
  );
}
