import { useCallback, useEffect, useRef, useState } from "react";
import type { ProjectSchedule } from "@shared/types/ProjectSchedule";
import type { ProjectScheduleSave } from "@shared/types/ProjectScheduleSave";
import { onProjectRunChanged, schedule } from "../utils/apiweaveClient";

type ScheduleSave = Omit<ProjectScheduleSave, "workspaceId" | "projectId">;

const isCurrent = (id: number, latest: number, shown: string, scope: string): boolean =>
  id === latest && shown === scope;

/**
 * One project's schedule, read through the desktop bridge. Reads again after
 * any change of a project run, and when the window regains focus, because a
 * missed time sends no event. Without the bridge an old host stays unloaded.
 * A first read that fails leaves `failed` set, so the card can offer Try again.
 */
export function useProjectSchedule(workspaceId: string, projectId: string) {
  const [current, setCurrent] = useState<ProjectSchedule | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const request = useRef(0);
  const hasLoaded = useRef(false);
  const scope = `${workspaceId}\u0000${projectId}`;
  const shownScope = useRef(scope);
  shownScope.current = scope;

  const reload = useCallback(async () => {
    if (!workspaceId || !projectId || !schedule.isAvailable()) return;
    const id = ++request.current;
    try {
      const next = await schedule.get({ workspaceId, projectId });
      if (!isCurrent(id, request.current, shownScope.current, scope)) return;
      setCurrent(next);
      setLoaded(true);
      setFailed(false);
      hasLoaded.current = true;
    } catch {
      if (!isCurrent(id, request.current, shownScope.current, scope)) return;
      if (!hasLoaded.current) setFailed(true);
      // Keep what is shown; the next event reads again.
    }
  }, [workspaceId, projectId, scope]);

  useEffect(() => {
    request.current += 1;
    hasLoaded.current = false;
    setCurrent(null);
    setLoaded(false);
    setFailed(false);
    void reload();
    return () => {
      request.current += 1;
    };
  }, [reload]);

  useEffect(() => {
    if (!workspaceId || !projectId) return;
    const unsubscribe = onProjectRunChanged((run) => {
      if (run.workspaceId === workspaceId && run.projectId === projectId) void reload();
    });
    const onFocus = () => void reload();
    window.addEventListener("focus", onFocus);
    return () => {
      unsubscribe();
      window.removeEventListener("focus", onFocus);
    };
  }, [workspaceId, projectId, reload]);

  useEffect(() => {
    if (current?.enabled !== true) return;
    const reading = setInterval(() => void reload(), 30_000);
    return () => clearInterval(reading);
  }, [current?.enabled, reload]);

  const save = useCallback(
    async (input: ScheduleSave): Promise<ProjectSchedule> => {
      const saved = await schedule.save({ workspaceId, projectId, ...input });
      if (shownScope.current === scope) {
        request.current += 1;
        setCurrent(saved);
        setLoaded(true);
        setFailed(false);
        hasLoaded.current = true;
      }
      return saved;
    },
    [workspaceId, projectId, scope],
  );

  const remove = useCallback(async (): Promise<void> => {
    await schedule.remove({ workspaceId, projectId });
    if (shownScope.current === scope) {
      request.current += 1;
      setCurrent(null);
      setLoaded(true);
      setFailed(false);
      hasLoaded.current = true;
    }
  }, [workspaceId, projectId, scope]);

  return { schedule: current, loaded, failed, save, remove, reload };
}
