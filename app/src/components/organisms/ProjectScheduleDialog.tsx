import { useEffect, useId, useRef, useState } from "react";
import { SCHEDULE_SAVE_CONFLICT_MESSAGE } from "@shared/constants/schedule";
import { appName } from "@shared/utils/appName";
import type { ProjectSchedule } from "@shared/types/ProjectSchedule";
import type { ProjectScheduleSave } from "@shared/types/ProjectScheduleSave";
import type { ScheduleTiming } from "@shared/types/ScheduleTiming";
import { Button } from "../atoms/Button";
import { Select } from "../atoms/Select";
import { FormField } from "../molecules/FormField";
import { Modal } from "../molecules/Modal";
import { Notice } from "../molecules/Notice";
import { ScheduleSecretList } from "../molecules/ScheduleSecretList";
import { useSchedulePreview } from "../../hooks/useSchedulePreview";
import { buildTiming, initialTimingFields, moveMinute } from "../../utils/scheduleTiming";
import { ScheduleTimingFields } from "./ScheduleTimingFields";
import type { ScopedEnvironment } from "../../types";

type ScheduleSaveInput = Omit<ProjectScheduleSave, "workspaceId" | "projectId">;

interface ProjectScheduleDialogProps {
  readonly workspaceId: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly environments: readonly ScopedEnvironment[];
  readonly environmentsLoaded: boolean;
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
const CHANGED_MESSAGE =
  "What this project sends has changed. Look at the list and save again.";

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function isChangedRefusal(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.message.includes(SCHEDULE_SAVE_CONFLICT_MESSAGE)
  );
}

function initialEnvironment(
  schedule: ProjectSchedule | null,
  defaultEnvironmentId: string | null,
): string {
  if (schedule !== null) return schedule.environmentId ?? NO_ENVIRONMENT;
  return defaultEnvironmentId ?? NO_ENVIRONMENT;
}

function environmentOptionsFor(
  environment: string,
  environments: readonly ScopedEnvironment[],
  loaded: boolean,
): { readonly value: string; readonly label: string }[] {
  const chosen = environments.some((item) => item.environmentId === environment);
  const missing = environment !== NO_ENVIRONMENT && (!loaded || !chosen);
  return [
    { value: NO_ENVIRONMENT, label: "No environment" },
    ...(loaded
      ? environments.map((item) => ({
          value: item.environmentId,
          label: item.name,
        }))
      : []),
    ...(missing
      ? [
          {
            value: environment,
            label: loaded ? "Environment was deleted" : "Reading environments…",
          },
        ]
      : []),
  ];
}

function isTypingTarget(active: Element | null): boolean {
  return (
    active instanceof HTMLElement &&
    (active.tagName === "INPUT" ||
      active.tagName === "TEXTAREA" ||
      active.tagName === "SELECT" ||
      active.isContentEditable)
  );
}

function turnOnNoteFor(
  schedule: ProjectSchedule | null,
  enabled: boolean,
): string | null {
  if (enabled) {
    return schedule === null || !schedule.enabled ? "Saving turns it on." : null;
  }
  return schedule !== null && !schedule.enabled
    ? "It stays off until you turn it on."
    : null;
}

function canSaveSchedule(
  preview: {
    readonly reading: boolean;
    readonly error: string | null;
    readonly uses: unknown;
  },
  timing: ScheduleTiming | null,
  saving: boolean,
): boolean {
  return (
    !preview.reading &&
    preview.error === null &&
    preview.uses !== null &&
    timing !== null &&
    !saving
  );
}

interface ScheduleDialogFooterProps {
  readonly reason: string | null;
  readonly note: string | null;
  readonly trayOff: boolean;
  readonly saving: boolean;
  readonly canSave: boolean;
  readonly formId: string;
  readonly onClose: () => void;
}

function ScheduleDialogFooter({
  reason,
  note,
  trayOff,
  saving,
  canSave,
  formId,
  onClose,
}: ScheduleDialogFooterProps) {
  return (
    <>
      <div className="mr-auto min-w-0 space-y-0.5 text-xs text-text-secondary">
        {reason !== null && <p>{reason}</p>}
        {note !== null && <p>{note}</p>}
        {trayOff && <p>Runs only while {appName()} is open.</p>}
      </div>
      <Button variant="ghost" onClick={onClose} disabled={saving}>
        Cancel
      </Button>
      <Button type="submit" form={formId} disabled={!canSave} loading={saving}>
        Save
      </Button>
    </>
  );
}

/** The fields of a project schedule, the secrets it would send, and Save as the consent. */
export function ProjectScheduleDialog({
  workspaceId,
  projectId,
  projectName,
  environments,
  environmentsLoaded,
  defaultEnvironmentId,
  schedule,
  enabled,
  trayOff,
  onSave,
  onSaved,
  onClose,
}: ProjectScheduleDialogProps) {
  const formId = useId();
  const initial = initialTimingFields(schedule);
  const [every, setEvery] = useState<ScheduleTiming["every"]>(initial.every);
  const [weekday, setWeekday] = useState(initial.weekday);
  const [time, setTime] = useState(initial.time);
  const [minute, setMinute] = useState(initial.minute);
  const [environment, setEnvironment] = useState(
    initialEnvironment(schedule, defaultEnvironmentId),
  );
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<string | null>(null);
  const conflictRef = useRef<HTMLDivElement | null>(null);
  const focusConflict = useRef(false);
  const environmentMissing =
    environmentsLoaded &&
    environment !== NO_ENVIRONMENT &&
    !environments.some((item) => item.environmentId === environment);
  const preview = useSchedulePreview(
    workspaceId,
    projectId,
    environment === NO_ENVIRONMENT ? null : environment,
    !environmentMissing,
  );
  const timing = buildTiming(every, weekday, time, minute);
  const canSave =
    !environmentMissing && canSaveSchedule(preview, timing, saving);

  useEffect(() => {
    if (!focusConflict.current || preview.reading || conflict === null) return;
    focusConflict.current = false;
    if (isTypingTarget(document.activeElement)) return;
    conflictRef.current?.scrollIntoView?.({ block: "nearest" });
    conflictRef.current?.focus({ preventScroll: true });
  }, [preview.reading, conflict]);

  const changeEnvironment = (next: string) => {
    setConflict(null);
    setSaveError(null);
    focusConflict.current = false;
    setEnvironment(next);
  };

  const changeEvery = (next: ScheduleTiming["every"]) => {
    const moved = moveMinute(every, next, time, minute);
    setTime(moved.time);
    setMinute(moved.minute);
    setEvery(next);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSave || timing === null || preview.uses === null) return;
    setSaving(true);
    setSaveError(null);
    setConflict(null);
    focusConflict.current = false;
    try {
      await onSave({
        timing,
        environmentId: environment === NO_ENVIRONMENT ? null : environment,
        enabled,
        shown: [...preview.uses],
      });
      setSaving(false);
      onSaved();
    } catch (error) {
      setSaving(false);
      if (isChangedRefusal(error)) {
        setConflict(CHANGED_MESSAGE);
        focusConflict.current = true;
        preview.readAgain();
      } else {
        setSaveError(errorMessage(error, "Failed to save the schedule"));
      }
    }
  };

  const environmentOptions = environmentOptionsFor(
    environment,
    environments,
    environmentsLoaded,
  );
  const blockedReason = environmentMissing
    ? "This environment was deleted. Choose another one."
    : preview.reading
      ? "Save is off while the list is read."
      : preview.error !== null
        ? "Save is off until the list is read."
        : null;
  const turnOnNote = turnOnNoteFor(schedule, enabled);
  const allowed = schedule !== null && schedule.enabled ? schedule.allowed : undefined;

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={`Schedule "${projectName}"`}
      size="md"
      footer={
        <ScheduleDialogFooter
          reason={blockedReason}
          note={turnOnNote}
          trayOff={trayOff}
          saving={saving}
          canSave={canSave}
          formId={formId}
          onClose={onClose}
        />
      }
    >
      <form
        id={formId}
        noValidate
        onSubmit={submit}
        className="flex flex-col gap-5 p-5"
      >
        <div className="grid grid-cols-2 gap-4">
          <ScheduleTimingFields
            every={every}
            weekday={weekday}
            time={time}
            minute={minute}
            onEveryChange={changeEvery}
            onWeekdayChange={setWeekday}
            onTimeChange={setTime}
            onMinuteChange={setMinute}
          />
          <FormField label="Environment">
            <Select
              value={environment}
              onChange={(event) => changeEnvironment(event.target.value)}
            >
              {environmentOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </FormField>
        </div>

        {conflict !== null && (
          <Notice
            ref={conflictRef}
            tone="warning"
            live
            tabIndex={-1}
          >
            {conflict}
          </Notice>
        )}
        {saveError !== null && <Notice tone="error">{saveError}</Notice>}

        <ScheduleSecretList
          reading={preview.reading}
          uses={preview.uses}
          error={preview.error}
          readAgain={preview.readAgain}
          environmentMissing={environmentMissing}
          hasEnvironment={environment !== NO_ENVIRONMENT}
          allowed={allowed}
        />
      </form>
    </Modal>
  );
}
