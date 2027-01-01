import { useEffect, useRef, useState } from "react";
import type { RunOperation } from "@shared/types/RunOperation";
import type { ResponseTimeCheckResult } from "@shared/types/ResponseTimeCheckResult";
import { Button } from "../atoms/Button";
import { Input } from "../atoms/Input";
import { CheckboxOption } from "../molecules/CheckboxOption";
import { Modal } from "../molecules/Modal";
import { apiweave } from "../../utils/apiweaveClient";
import { formatRunDuration } from "../../utils/formatRunTime";
import { suggestedLimitMs } from "../../utils/responseTimeLimit";
import type { ResponseTimeCheckDialogProps } from "../../types";

const NUMBER_ERROR = "Enter a whole number from 1 to 600000.";
const WORKFLOW_ERROR = "Choose at least one workflow.";

function linesFor(name: string, result: ResponseTimeCheckResult): string[] {
  const lines: string[] = [];
  if (result.added > 0) lines.push(`${name}: ${result.added === 1 ? "check added" : `${result.added} checks added`}.`);
  if (result.already > 0) lines.push(`${name}: already has a response-time check.`);
  for (const blocked of result.blocked) {
    const after = blocked.label ?? "the request";
    lines.push(
      blocked.reason === "merge"
        ? `${name}: not added after ${after}. The next step joins branches and reads their results. Add it on the canvas.`
        : `${name}: not added after ${after}. The next step reads the previous result, and the check would take its place. Add it on the canvas.`,
    );
  }
  return lines;
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function numberErrorFor(limit: string): string | null {
  const value = limit.trim();
  const maxMs = Number(value);
  return /^\d+$/.test(value) && maxMs >= 1 && maxMs <= 600000 ? null : NUMBER_ERROR;
}

async function resultFor(workflow: RunOperation["workflows"][number], snapshot: RunOperation, workspaceId: string, maxMs: number): Promise<string[]> {
  try {
    const result = await apiweave.assertions.addResponseTimeCheck({
      workspaceId,
      workflowId: workflow.workflowId,
      method: snapshot.method,
      path: snapshot.path,
      maxMs,
    });
    return linesFor(workflow.name, result);
  } catch (error) {
    return [`${workflow.name}: not added. ${messageOf(error)}`];
  }
}

async function resultsFor(workflows: readonly RunOperation["workflows"][number][], snapshot: RunOperation, workspaceId: string, maxMs: number): Promise<string[]> {
  const lines: string[] = [];
  for (const workflow of workflows) lines.push(...(await resultFor(workflow, snapshot, workspaceId, maxMs)));
  return lines;
}

/** Adds a response-time assertion for a slower API call to the workflows that call it. */
export function ResponseTimeCheckDialog({ operation, workspaceId, onClose }: ResponseTimeCheckDialogProps) {
  // Home refreshes while the dialog is open; the names and limits it opened with are what its calls and answer keep.
  const [snapshot] = useState(operation);
  const [limit, setLimit] = useState(() => String(suggestedLimitMs(snapshot.pace.usualMs ?? 0)));
  const [ticked, setTicked] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(snapshot.workflows.map((workflow) => [workflow.workflowId, true])),
  );
  const tickedCount = snapshot.workflows.filter((workflow) => ticked[workflow.workflowId] === true).length;
  const [numberError, setNumberError] = useState<string | null>(null);
  const [workflowError, setWorkflowError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState<string[] | null>(null);
  const sending = useRef(false);
  const firstLine = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (lines !== null) firstLine.current?.focus();
  }, [lines]);

  const close = (): void => {
    if (!busy) onClose();
  };

  const submit = async (): Promise<void> => {
    if (sending.current) return;
    if (lines !== null) return;
    const maxMs = Number(limit);
    const numberError = numberErrorFor(limit);
    const workflowError = tickedCount === 0 ? WORKFLOW_ERROR : null;
    setNumberError(numberError);
    setWorkflowError(workflowError);
    if (numberError !== null || workflowError !== null) return;
    sending.current = true;
    setBusy(true);
    const chosen = snapshot.workflows.filter((workflow) => ticked[workflow.workflowId] === true);
    const resultLines = await resultsFor(chosen, snapshot, workspaceId, maxMs);
    sending.current = false;
    setBusy(false);
    setLines(resultLines);
  };

  const call = `${snapshot.method} ${snapshot.path}`;

  return (
    <Modal
      isOpen
      onClose={close}
      title="Add a response-time check"
      size="sm"
      footer={
        lines === null ? (
          <>
            <Button variant="ghost" disabled={busy} onClick={close}>Cancel</Button>
            <Button variant="primary" loading={busy} onClick={() => void submit()}>{busy ? "Adding…" : "Add check"}</Button>
          </>
        ) : (
          <Button variant="primary" onClick={onClose}>Done</Button>
        )
      }
    >
      <div className="space-y-4 p-5">
        {lines === null ? (
          <>
            <div>
              <div className="flex items-end gap-2">
                <Input
                  label={`Fail the run when ${call} takes longer than`}
                  type="number" min={1} max={600000} step={1} value={limit}
                  aria-invalid={numberError !== null || undefined}
                  onChange={(event) => {
                    setLimit(event.target.value);
                    setNumberError(null);
                  }}
                />
                <span aria-hidden="true" className="flex h-8 shrink-0 items-center text-body text-text-secondary">ms</span>
              </div>
              {numberError !== null && <p className="pt-1.5 text-xs text-status-error">{numberError}</p>}
              <p className="pt-1.5 text-xs text-text-secondary">
                Usually {formatRunDuration(snapshot.pace.usualMs)}. Recently {formatRunDuration(snapshot.pace.recentMs)}.
              </p>
            </div>
            <div>
              <p className="mb-2 text-body text-text-primary">The check is added after this request in:</p>
              <div className="space-y-2">
                {snapshot.workflows.map((workflow) => (
                  <CheckboxOption
                    key={workflow.workflowId}
                    label={workflow.name}
                    checked={ticked[workflow.workflowId] === true}
                    onChange={(checked) => {
                      setTicked((old) => ({ ...old, [workflow.workflowId]: checked }));
                      setWorkflowError(null);
                    }}
                  />
                ))}
              </div>
              {workflowError !== null && <p className="pt-1.5 text-xs text-status-error">{workflowError}</p>}
            </div>
          </>
        ) : (
          <div role="status" className="space-y-3">
            {lines.map((line, index) => (
              <div
                key={`${index}-${line}`}
                ref={index === 0 ? firstLine : undefined}
                tabIndex={index === 0 ? -1 : undefined}
                className="text-body text-text-primary"
              >
                {line}
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
