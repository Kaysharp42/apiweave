import { useEffect, useId, useRef, useState } from "react";
import type { ProjectSchedule } from "@shared/types/ProjectSchedule";
import type { ProjectScheduleSave } from "@shared/types/ProjectScheduleSave";
import type { ScheduleSecretUse } from "@shared/types/ScheduleSecretUse";
import type { ScheduleTiming } from "@shared/types/ScheduleTiming";
import { Button } from "../atoms/Button";
import { Input } from "../atoms/Input";
import { Select } from "../atoms/Select";
import { Spinner } from "../atoms/Spinner";
import { FormField } from "../molecules/FormField";
import { Modal } from "../molecules/Modal";
import { Notice } from "../molecules/Notice";
import { schedule as scheduleClient } from "../../utils/apiweaveClient";
import type { ScopedEnvironment } from "../../types";

type ScheduleSaveInput = Omit<ProjectScheduleSave, "workspaceId" | "projectId">;

interface ProjectScheduleDialogProps {
  readonly workspaceId: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly environments: readonly ScopedEnvironment[];
  readonly defaultEnvironmentId: string | null;
  /** A snapshot taken when the dialog opened, so later reads do not edit the fields. */
  readonly schedule: ProjectSchedule | null;
  readonly enabled: boolean;
  readonly trayOff: boolean;
  readonly onSave: (input: ScheduleSaveInput) => Promise<ProjectSchedule>;
  readonly onSaved: () => void;
  readonly onClose: () => void;
}

const NO_ENVIRONMENT = "";
const CHANGED_MESSAGE = "What this project sends has changed. Look at the list and save again.";
const SECTION_HEADING = "mb-2 text-xs font-semibold text-text-secondary";

const RUNS_OPTIONS = [["hour", "Every hour"], ["day", "Every day"], ["weekday", "Every weekday"], ["week", "Every week"]]
  .map(([value, label]) => ({ value, label }));
const WEEKDAY_OPTIONS = [["1", "Monday"], ["2", "Tuesday"], ["3", "Wednesday"], ["4", "Thursday"], ["5", "Friday"], ["6", "Saturday"], ["0", "Sunday"]]
  .map(([value, label]) => ({ value, label }));

const pad = (value: number): string => String(value).padStart(2, "0");
const errorMessage = (error: unknown, fallback: string): string =>
  error instanceof Error && error.message ? error.message : fallback;
const isChangedRefusal = (error: unknown): boolean =>
  error instanceof Error && error.message.includes("has changed since it was shown");

function parseTime(value: string): { hour: number; minute: number } | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour > 23 || minute > 59 ? null : { hour, minute };
}

/** The fields of a project schedule, the secrets it would send, and Save as the consent. */
// fallow-ignore-next-line complexity -- the dialog is one coordinator for the form fields, the preview read and its race, save refusal and the shown list; its pure rules live in the helpers above.
export function ProjectScheduleDialog({
  workspaceId, projectId, projectName, environments, defaultEnvironmentId, schedule,
  enabled, trayOff, onSave, onSaved, onClose,
}: ProjectScheduleDialogProps) {
  const formId = useId();
  const initial = schedule?.timing;
  const [every, setEvery] = useState<ScheduleTiming["every"]>(initial?.every ?? "weekday");
  const [weekday, setWeekday] = useState(initial?.every === "week" ? initial.weekday : 1);
  const [time, setTime] = useState(initial && initial.every !== "hour" ? `${pad(initial.hour)}:${pad(initial.minute)}` : "08:00");
  const [minute, setMinute] = useState(initial !== undefined ? String(initial.minute) : "0");
  const [environment, setEnvironment] = useState(schedule !== null ? schedule.environmentId ?? NO_ENVIRONMENT : defaultEnvironmentId ?? NO_ENVIRONMENT);
  const [preview, setPreview] = useState<{ reading: boolean; uses: readonly ScheduleSecretUse[] | null; error: string | null }>({ reading: true, uses: null, error: null });
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<string | null>(null);
  const previewRequest = useRef(0);
  const currentEnvironment = useRef(environment);
  currentEnvironment.current = environment;

  useEffect(() => {
    const request = ++previewRequest.current;
    const requested = environment;
    setPreview({ reading: true, uses: null, error: null });
    void scheduleClient
      .preview({ workspaceId, projectId, environmentId: requested === NO_ENVIRONMENT ? null : requested })
      .then(
        (uses) => {
          if (request === previewRequest.current && currentEnvironment.current === requested) {
            setPreview({ reading: false, uses, error: null });
          }
        },
        (error: unknown) => {
          if (request === previewRequest.current && currentEnvironment.current === requested) {
            setPreview({ reading: false, uses: null, error: errorMessage(error, "Failed to read what this project sends") });
          }
        },
      );
    return () => {
      previewRequest.current += 1;
    };
  }, [workspaceId, projectId, environment, attempt]);

  const parsed = parseTime(time);
  const minuteNumber = /^\d{1,2}$/.test(minute.trim()) ? Number(minute) : Number.NaN;
  const minuteValid = Number.isInteger(minuteNumber) && minuteNumber >= 0 && minuteNumber <= 59;
  const timeError = every !== "hour" && parsed === null ? "Choose a time" : undefined;
  const minuteError = every === "hour" && !minuteValid ? "Enter a minute from 0 to 59" : undefined;
  const timingValid = every === "hour" ? minuteValid : parsed !== null;
  const canSave = !preview.reading && preview.error === null && preview.uses !== null && timingValid && !saving;

  const readAgain = () => {
    setPreview((value) => ({ ...value, reading: true }));
    setAttempt((value) => value + 1);
  };
  const changeEnvironment = (next: string) => {
    setConflict(null);
    setSaveError(null);
    setEnvironment(next);
  };
  const changeEvery = (next: ScheduleTiming["every"]) => {
    if (next === "hour" && every !== "hour" && parsed !== null) setMinute(String(parsed.minute));
    if (next !== "hour" && every === "hour" && minuteValid) setTime(`${pad(parsed?.hour ?? 8)}:${pad(minuteNumber)}`);
    setEvery(next);
  };
  const buildTiming = (): ScheduleTiming | null => {
    if (every === "hour") return minuteValid ? { every: "hour", minute: minuteNumber } : null;
    if (parsed === null) return null;
    return every === "week"
      ? { every: "week", weekday, hour: parsed.hour, minute: parsed.minute }
      : { every, hour: parsed.hour, minute: parsed.minute };
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const timing = buildTiming();
    if (!canSave || timing === null || preview.uses === null) return;
    setSaving(true);
    setSaveError(null);
    try {
      await onSave({ timing, environmentId: environment === NO_ENVIRONMENT ? null : environment, enabled, shown: [...preview.uses] });
      setSaving(false);
      onSaved();
    } catch (error) {
      setSaving(false);
      if (isChangedRefusal(error)) {
        setConflict(CHANGED_MESSAGE);
        readAgain();
      } else {
        setSaveError(errorMessage(error, "Failed to save the schedule"));
      }
    }
  };

  const missingEnvironment = environment !== NO_ENVIRONMENT && !environments.some((item) => item.environmentId === environment);
  const environmentOptions = [
    { value: NO_ENVIRONMENT, label: "No environment" },
    ...environments.map((item) => ({ value: item.environmentId, label: item.name })),
    ...(missingEnvironment ? [{ value: environment, label: "Environment was deleted" }] : []),
  ];

  const footer = (
    <>
      <div className="mr-auto min-w-0 space-y-0.5 text-xs text-text-secondary">
        {preview.reading ? <p>Save is off while the list is read.</p> : preview.error !== null && <p>Save is off until the list is read.</p>}
        {trayOff && <p>Runs only while APIWeave is open.</p>}
      </div>
      <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
      <Button type="submit" form={formId} disabled={!canSave} loading={saving}>Save</Button>
    </>
  );

  return (
    <Modal isOpen onClose={onClose} title={`Schedule "${projectName}"`} size="md" footer={footer}>
      <form id={formId} noValidate onSubmit={submit} className="flex flex-col gap-5 p-5">
        <div className="grid grid-cols-2 gap-4">
          <FormField label="Runs">
            <Select value={every} onChange={(event) => changeEvery(event.target.value as ScheduleTiming["every"])}>
              {RUNS_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </Select>
          </FormField>
          {every === "week" && (
            <FormField label="Day">
              <Select value={String(weekday)} onChange={(event) => setWeekday(Number(event.target.value))}>
                {WEEKDAY_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </Select>
            </FormField>
          )}
          {every === "hour" ? (
            <FormField label="Minute">
              <Input type="number" min={0} max={59} value={minute} {...(minuteError !== undefined ? { error: minuteError } : {})}
                onChange={(event) => setMinute(event.target.value)} />
            </FormField>
          ) : (
            <FormField label="Time">
              <Input type="time" value={time} {...(timeError !== undefined ? { error: timeError } : {})}
                onChange={(event) => setTime(event.target.value)} />
            </FormField>
          )}
          <FormField label="Environment">
            <Select value={environment} onChange={(event) => changeEnvironment(event.target.value)}>
              {environmentOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </Select>
          </FormField>
        </div>

        <section aria-label="Sent while nobody is here">
          <h3 className={SECTION_HEADING}>Sent while nobody is here</h3>
          {preview.reading ? (
            <p role="status" className="flex items-center gap-2 text-body text-text-secondary">
              <Spinner size="sm" />Reading what this project sends…
            </p>
          ) : preview.error !== null ? (
            <Notice tone="error" action={<Button variant="secondary" size="sm" onClick={readAgain}>Try again</Button>}>
              {preview.error}
            </Notice>
          ) : preview.uses !== null && preview.uses.length === 0 ? (
            <p className="text-body text-text-secondary">These workflows send no secrets.</p>
          ) : (
            <>
              <ul aria-label="Sent while nobody is here" className="space-y-2">
                {preview.uses?.map((use) => (
                  <li key={use.workflowId} className="rounded-(--aw-radius-md) border border-border px-3 py-2">
                    <p className="text-body font-medium text-text-primary wrap-anywhere">{use.workflowName}</p>
                    <p className="text-xs text-text-secondary wrap-anywhere">{use.secretNames.join(", ")}</p>
                    <p className="text-xs text-text-secondary wrap-anywhere">
                      {use.destinations.length === 0 ? "to no destination" : `to ${use.destinations.join(", ")}`}
                    </p>
                    {use.runsScripts && <p className="text-xs text-text-secondary">Its scripts can read these secrets.</p>}
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-text-secondary">If this changes, the run is refused until you save the schedule again.</p>
            </>
          )}
        </section>

        {conflict !== null && <Notice tone="warning">{conflict}</Notice>}
        {saveError !== null && <Notice tone="error">{saveError}</Notice>}
      </form>
    </Modal>
  );
}
