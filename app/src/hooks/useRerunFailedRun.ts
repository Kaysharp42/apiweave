import { useCallback } from "react";
import { toast } from "sonner";
import useMissingRunInputsStore from "../stores/MissingRunInputsStore";
import { apiweave, IpcError } from "../utils/apiweaveClient";
import { refusedRunInputs, workflowRefusal } from "../utils/refusedRunInputs";

/**
 * Rerun a finished run's failed steps from outside the canvas, in the
 * environment that run used: the steps before them keep that run's results.
 *
 * Like the canvas's own rerun, it asks first whether every value the run reads
 * is set, and a missing one opens the app's missing-inputs dialog rather than
 * starting a run that sends a placeholder. The new run reaches Home through the
 * run-started broadcast, like any run Home did not start. Resolves with the
 * new run's id, or null when nothing started.
 */
export function useRerunFailedRun(workspaceId: string) {
  return useCallback(
    async (workflowId: string, fromRunId: string, environmentId: string | null): Promise<string | null> => {
      // Null is sent as null: omitting it would mean the workflow's saved environment.
      const environment = { selectedEnvironmentId: environmentId };
      try {
        const inputs = await apiweave.runs.checkInputs({ workspaceId, workflowId, ...environment });
        if (inputs.missing.length > 0) {
          useMissingRunInputsStore.getState().show(workflowRefusal(inputs), null);
          return null;
        }
        const run = await apiweave.runs.create({ workspaceId, workflowId, ...environment, resume: { fromRunId } });
        return run.runId;
      } catch (error) {
        const refused = refusedRunInputs(error);
        if (refused !== null) {
          useMissingRunInputsStore.getState().show(refused, null);
          return null;
        }
        toast.error(error instanceof IpcError ? error.message : "Failed to rerun the failed steps");
        return null;
      }
    },
    [workspaceId],
  );
}
