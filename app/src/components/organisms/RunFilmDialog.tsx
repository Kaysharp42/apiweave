import { useEffect, useState } from "react";
import type { RunFilm } from "@shared/types/RunFilm";
import { useScopeContext } from "../../hooks/useScopeContext";
import type { RunFilmDialogProps } from "../../types/RunFilmDialogProps";
import { apiweave, IpcError } from "../../utils/apiweaveClient";
import { Spinner } from "../atoms/Spinner";
import { Modal } from "../molecules/Modal";
import { Notice } from "../molecules/Notice";
import { RunFilmPlayer } from "./RunFilmPlayer";

/** Watch a finished run: what was sent, what was checked and what failed, at a speed a person can follow. */
export function RunFilmDialog({ runId, onClose, onShowStep }: RunFilmDialogProps) {
  const { workspaceId } = useScopeContext();
  const [film, setFilm] = useState<RunFilm | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (runId === null || !workspaceId) return;
    let cancelled = false;
    setFilm(null);
    setError(null);
    apiweave.runs
      .film(workspaceId, runId)
      .then((loaded) => {
        if (!cancelled) setFilm(loaded);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof IpcError ? cause.message : "The video could not be made.");
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId, runId]);

  return (
    <Modal isOpen={runId !== null} onClose={onClose} title={film === null ? "Watch run" : `Watch run: ${film.workflowName}`} size="xl">
      {error !== null ? (
        <div className="p-4">
          <Notice tone="error">{error}</Notice>
        </div>
      ) : film === null || !workspaceId ? (
        <div className="flex items-center justify-center py-24">
          <Spinner size="lg" />
        </div>
      ) : (
        <RunFilmPlayer key={film.runId} film={film} workspaceId={workspaceId} onShowStep={(nodeId) => onShowStep(film.runId, nodeId)} />
      )}
    </Modal>
  );
}
