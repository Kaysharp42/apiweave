import { useCallback, useEffect, useRef, useState } from "react";
import type { ScheduleSecretUse } from "@shared/types/ScheduleSecretUse";
import { schedule as scheduleClient } from "../utils/apiweaveClient";

type PreviewState = {
  readonly reading: boolean;
  readonly uses: readonly ScheduleSecretUse[] | null;
  readonly error: string | null;
};

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

/**
 * What a scheduled run would send in one environment. The bridge is asked
 * again when the environment changes or the person tries again, and an older
 * answer never replaces a newer one.
 */
export function useSchedulePreview(
  workspaceId: string,
  projectId: string,
  environmentId: string | null,
  read = true,
) {
  const [state, setState] = useState<PreviewState>({
    reading: true,
    uses: null,
    error: null,
  });
  const [attempt, setAttempt] = useState(0);
  const request = useRef(0);
  const currentEnvironment = useRef(environmentId);
  currentEnvironment.current = environmentId;

  useEffect(() => {
    const id = ++request.current;
    if (!read) {
      setState({ reading: false, uses: null, error: null });
      return () => {
        request.current += 1;
      };
    }
    const requested = environmentId;
    setState({ reading: true, uses: null, error: null });
    void scheduleClient.preview({ workspaceId, projectId, environmentId: requested }).then(
      (uses) => {
        if (id === request.current && currentEnvironment.current === requested) {
          setState({ reading: false, uses, error: null });
        }
      },
      (error: unknown) => {
        if (id === request.current && currentEnvironment.current === requested) {
          setState({
            reading: false,
            uses: null,
            error: errorMessage(error, "Failed to read what this project sends"),
          });
        }
      },
    );
    return () => {
      request.current += 1;
    };
  }, [workspaceId, projectId, environmentId, read, attempt]);

  const readAgain = useCallback(() => {
    setState((value) => ({ ...value, reading: true }));
    setAttempt((value) => value + 1);
  }, []);

  return { reading: state.reading, uses: state.uses, error: state.error, readAgain };
}
