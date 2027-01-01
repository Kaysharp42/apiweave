import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { AlertTriangle } from "lucide-react";
import type { RunOperation } from "@shared/types/RunOperation";
import type { ResponseTimeCheckResult } from "@shared/types/ResponseTimeCheckResult";
import { Button } from "../atoms/Button";
import { Input } from "../atoms/Input";
import { CheckboxOption } from "../molecules/CheckboxOption";
import { Modal } from "../molecules/Modal";
import { ModalFormFooter } from "../molecules/ModalFormFooter";
import { apiweave } from "../../utils/apiweaveClient";
import { formatRunDuration } from "../../utils/formatRunTime";
import { suggestedLimitMs } from "../../utils/responseTimeLimit";
import type { ResponseTimeCheckDialogProps } from "../../types";

const NUMBER_ERROR = "Enter a whole number from 1 to 600000.";
const WORKFLOW_ERROR = "Choose at least one workflow.";
const CONFLICT_ERROR = "The workflow was changed at the same moment. Try again.";

interface ResultLine {
  readonly text: string;
  readonly warning: boolean;
}

function linesFor(name: string, result: ResponseTimeCheckResult): ResultLine[] {
  const lines: ResultLine[] = [];
  if (result.added > 0) {
    lines.push({ text: `${name}: ${result.added === 1 ? "check added" : `${result.added} checks added`}.`, warning: false });
  }
  if (result.already > 0) {
    lines.push({ text: `${name}: already has a response-time check. Its limit was not changed.`, warning: false });
  }
  for (const blocked of result.blocked) {
    const after = blocked.label ?? "the request";
    lines.push({
      text:
        blocked.reason === "merge"
          ? `${name}: not added after ${after}. The next step joins branches and reads their results. Add it on the canvas.`
          : `${name}: not added after ${after}. The next step reads the previous result, and the check would take its place. Add it on the canvas.`,
      warning: true,
    });
  }
  return lines;
}

const messageOf = (error: unknown): string => {
  if (typeof error === "object" && error !== null && "code" in error && error.code === "conflict") {
    return CONFLICT_ERROR;
  }
  return error instanceof Error ? error.message : String(error);
};

function numberErrorFor(limit: string): string | null {
  const value = limit.trim();
  const maxMs = Number(value);
  return /^\d+$/.test(value) && maxMs >= 1 && maxMs <= 600000 ? null : NUMBER_ERROR;
}

async function resultFor(
  workflow: RunOperation["workflows"][number],
  snapshot: RunOperation,
  workspaceId: string,
  maxMs: number,
): Promise<ResultLine[]> {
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
    return [{ text: `${workflow.name}: not added. ${messageOf(error)}`, warning: true }];
  }
}

async function resultsFor(
  workflows: readonly RunOperation["workflows"][number][],
  snapshot: RunOperation,
  workspaceId: string,
  maxMs: number,
): Promise<ResultLine[]> {
  const lines: ResultLine[] = [];
  for (const workflow of workflows) lines.push(...(await resultFor(workflow, snapshot, workspaceId, maxMs)));
  return [...lines.filter((line) => line.warning), ...lines.filter((line) => !line.warning)];
}

function helperTextFor(snapshot: RunOperation, environmentName: string | null): string {
  const where = environmentName === null || environmentName === "" ? "" : ` on ${environmentName}`;
  return `Usually ${formatRunDuration(snapshot.pace.usualMs)}, recently ${formatRunDuration(snapshot.pace.recentMs)}${where}. The check counts in every environment.`;
}

/** Adds a response-time assertion for a slower API call to the workflows that call it. */
export function ResponseTimeCheckDialog({ operation, workspaceId, environmentName, onClose }: ResponseTimeCheckDialogProps) {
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
  const [lines, setLines] = useState<ResultLine[] | null>(null);
  const sending = useRef(false);
  const formId = useId();
  const numberRef = useRef<HTMLInputElement>(null);
  const firstTickRef = useRef<HTMLInputElement>(null);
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
    const numberProblem = numberErrorFor(limit);
    const workflowProblem = tickedCount === 0 ? WORKFLOW_ERROR : null;
    setNumberError(numberProblem);
    setWorkflowError(workflowProblem);
    if (numberProblem !== null || workflowProblem !== null) {
      if (numberProblem !== null) numberRef.current?.focus();
      else firstTickRef.current?.focus();
      return;
    }
    sending.current = true;
    setBusy(true);
    const chosen = snapshot.workflows.filter((workflow) => ticked[workflow.workflowId] === true);
    const resultLines = await resultsFor(chosen, snapshot, workspaceId, maxMs);
    sending.current = false;
    setBusy(false);
    setLines(resultLines);
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void submit();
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
          <ModalFormFooter
            formId={formId}
            submitLabel={busy ? "Adding…" : "Add check"}
            onCancel={close}
            busy={busy}
            canSubmit={!busy}
          />
        ) : (
          <Button variant="primary" onClick={onClose}>Done</Button>
        )
      }
    >
      <div className="space-y-4 p-5">
        {lines === null ? (
          <form id={formId} noValidate onSubmit={onSubmit} className="space-y-4">
            <div>
              <Input
                ref={numberRef}
                label={
                  <>
                    Fail the run when <span className="wrap-anywhere">{call}</span> takes longer than (ms)
                  </>
                }
                type="number" min={1} max={600000} step={1} value={limit}
                {...(numberError !== null ? { error: numberError } : {})}
                helperText={helperTextFor(snapshot, environmentName)}
                onChange={(event) => {
                  setLimit(event.target.value);
                  setNumberError(null);
                }}
              />
            </div>
            <fieldset>
              <legend className="mb-2 text-body text-text-primary">The check is added after this request in:</legend>
              <div className="space-y-2">
                {snapshot.workflows.map((workflow, index) => (
                  <CheckboxOption
                    key={workflow.workflowId}
                    label={workflow.name}
                    checked={ticked[workflow.workflowId] === true}
                    {...(index === 0 ? { inputRef: firstTickRef } : {})}
                    onChange={(checked) => {
                      setTicked((old) => ({ ...old, [workflow.workflowId]: checked }));
                      setWorkflowError(null);
                    }}
                  />
                ))}
              </div>
              {workflowError !== null && <p role="alert" className="pt-1.5 text-xs text-status-error">{workflowError}</p>}
            </fieldset>
          </form>
        ) : (
          <div role="status" className="space-y-3">
            {lines.map((line, index) => (
              <div
                key={`${index}-${line.text}`}
                ref={index === 0 ? firstLine : undefined}
                tabIndex={index === 0 ? -1 : undefined}
                className="flex items-start gap-2 text-body text-text-primary"
              >
                {line.warning && (
                  <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-status-warning" />
                )}
                <span>{line.text}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
