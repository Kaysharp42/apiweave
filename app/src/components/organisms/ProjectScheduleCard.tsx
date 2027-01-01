import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { appName } from "@shared/utils/appName";
import { Button } from "../atoms/Button";
import { Toggle } from "../atoms/Toggle";
import { ActionMenu } from "../molecules/ActionMenu";
import { Card } from "../molecules/Card";
import { ConfirmDialog } from "../molecules/ConfirmDialog";
import { Notice } from "../molecules/Notice";
import { ProjectScheduleDialog } from "./ProjectScheduleDialog";
import { useProjectSchedule } from "../../hooks/useProjectSchedule";
import { desktop } from "../../utils/apiweaveClient";
import { missedText, nextText, timingText } from "../../utils/scheduleText";
import type { ProjectSchedule } from "@shared/types/ProjectSchedule";
import type { ScopedEnvironment } from "../../types";

interface ProjectScheduleCardProps {
  readonly workspaceId: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly environments: readonly ScopedEnvironment[];
  readonly environmentsLoaded: boolean;
  readonly defaultEnvironmentId: string | null;
  readonly backgroundHref: string;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function scheduleEnvironment(
  schedule: ProjectSchedule,
  environments: readonly ScopedEnvironment[],
  loaded: boolean,
): { readonly name: string | null; readonly gone: boolean } {
  if (!loaded) return { name: null, gone: false };
  if (schedule.environmentId === null) {
    return { name: "No environment", gone: false };
  }
  const name =
    environments.find((item) => item.environmentId === schedule.environmentId)
      ?.name ?? null;
  return { name, gone: name === null };
}

function missedNotice(
  schedule: ProjectSchedule,
  environment: { readonly name: string | null },
  environmentGone: boolean,
  changed: boolean,
): string | null {
  if (schedule.missed === null) return null;
  if (
    schedule.missed.reason === "refused" &&
    (environmentGone || changed)
  ) {
    return null;
  }
  return missedText(
    schedule.missed,
    schedule.environmentId === null ? null : environment,
  );
}

/** The project's schedule: its timing, next run, missed time and the controls for it. */
export function ProjectScheduleCard({
  workspaceId,
  projectId,
  projectName,
  environments,
  environmentsLoaded,
  defaultEnvironmentId,
  backgroundHref,
}: ProjectScheduleCardProps) {
  const { schedule, loaded, failed, save, remove, reload } = useProjectSchedule(workspaceId, projectId);
  const [dialog, setDialog] = useState<{ enabled: boolean; schedule: ProjectSchedule | null } | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [tray, setTray] = useState<{ off: boolean; link: boolean } | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const switchArea = useRef<HTMLDivElement | null>(null);
  const scheduleButton = useRef<HTMLButtonElement | null>(null);
  const focusTimer = useRef<number | undefined>(undefined);

  useEffect(() => () => {
    if (focusTimer.current !== undefined) window.clearTimeout(focusTimer.current);
  }, []);

  const openDialog = (enabled: boolean, from?: HTMLElement | null) => {
    opener.current = from ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setDialog({ enabled, schedule });
  };

  const savedDialog = () => {
    setDialog(null);
    const target = opener.current;
    if (focusTimer.current !== undefined) window.clearTimeout(focusTimer.current);
    // After the modal's own focus return, and after a first save replaces the opener with the switch.
    focusTimer.current = window.setTimeout(() => {
      const element = target?.isConnected ? target : switchArea.current?.querySelector<HTMLElement>('input[role="switch"]');
      element?.focus({ preventScroll: true });
    }, 250);
  };

  useEffect(() => {
    if (!loaded) return;
    const request = desktop.getBackground();
    if (request === undefined) {
      setTray({ off: true, link: false });
      return;
    }
    let current = true;
    void request.then(
      (settings) => {
        if (current) setTray({ off: !settings.closeToTray, link: true });
      },
      () => {
        if (current) setTray({ off: true, link: false });
      },
    );
    return () => {
      current = false;
    };
  }, [loaded]);

  if (!loaded && failed) {
    return (
      <Card title="Schedule">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-body text-text-secondary">The schedule could not be read.</p>
          <Button variant="secondary" size="sm" onClick={() => void reload()}>
            Try again
          </Button>
        </div>
      </Card>
    );
  }

  if (!loaded) return null;

  const switchOff = async () => {
    if (schedule === null) return;
    try {
      await save({
        timing: schedule.timing,
        environmentId: schedule.environmentId,
        enabled: false,
        shown: [],
      });
    } catch (error) {
      toast.error(errorMessage(error, "Failed to turn the schedule off"));
    }
  };

  const removeSchedule = async () => {
    try {
      await remove();
      if (focusTimer.current !== undefined) window.clearTimeout(focusTimer.current);
      focusTimer.current = window.setTimeout(() => {
        scheduleButton.current?.focus({ preventScroll: true });
      }, 250);
    } catch (error) {
      toast.error(errorMessage(error, "Failed to remove the schedule"));
    }
  };

  const trayLine =
    tray?.off === true ? (
      <p className="text-xs text-text-secondary">
        Runs only while {appName()} is open.{" "}
        {tray.link && (
          <Link className="text-primary underline underline-offset-2" to={backgroundHref}>
            Keep it in the tray
          </Link>
        )}
      </p>
    ) : null;

  const dialogElement = dialog === null ? null : (
    <ProjectScheduleDialog
      workspaceId={workspaceId}
      projectId={projectId}
      projectName={projectName}
      environments={environments}
      environmentsLoaded={environmentsLoaded}
      defaultEnvironmentId={defaultEnvironmentId}
      schedule={dialog.schedule}
      enabled={dialog.enabled}
      trayOff={tray?.off === true}
      onSave={save}
      onSaved={savedDialog}
      onClose={() => setDialog(null)}
    />
  );

  if (schedule === null) {
    return (
      <Card title="Schedule">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-body text-text-secondary">This project runs only when you start it.</p>
            <Button
              ref={scheduleButton}
              variant="secondary"
              size="sm"
              aria-haspopup="dialog"
              aria-expanded={dialog !== null}
              onClick={(event) => openDialog(true, event.currentTarget)}
            >
              Schedule…
            </Button>
          </div>
        </div>
        {dialogElement}
      </Card>
    );
  }

  const environment = scheduleEnvironment(
    schedule,
    environments,
    environmentsLoaded,
  );
  const timing =
    environment.name === null
      ? timingText(schedule.timing)
      : `${timingText(schedule.timing)} · ${environment.name}`;
  const next =
    schedule.enabled && schedule.nextAt !== null ? nextText(schedule.nextAt, new Date()) : "Off";
  const changed = schedule.changed && !environment.gone;
  const missed = missedNotice(
    schedule,
    environment,
    environment.gone,
    schedule.changed,
  );

  return (
    <Card title="Schedule">
      <div className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-body text-text-primary">{timing}</p>
            <p className="text-xs text-text-secondary">{next}</p>
          </div>
          <div ref={switchArea} className="flex flex-wrap items-center gap-2">
            <Toggle
              label="On"
              aria-label="Schedule"
              checked={schedule.enabled}
              onChange={(event) => {
                if (event.target.checked) openDialog(true, event.target);
                else void switchOff();
              }}
            />
            <Button
              variant="secondary"
              size="sm"
              aria-haspopup="dialog"
              aria-expanded={dialog !== null}
              onClick={(event) => openDialog(schedule.enabled, event.currentTarget)}
            >
              Change…
            </Button>
            <ActionMenu
              label="More schedule actions"
              items={[
                {
                  label: "Remove",
                  icon: Trash2,
                  intent: "error",
                  onSelect: () => setConfirmRemove(true),
                },
              ]}
            />
          </div>
        </div>
        {environment.gone && (
          <Notice tone="warning">Its environment was deleted. Choose another one.</Notice>
        )}
        {changed && (
          <Notice
            tone="warning"
            action={
              <Button
                variant="secondary"
                size="sm"
                aria-haspopup="dialog"
                aria-expanded={dialog !== null}
                onClick={(event) => openDialog(schedule.enabled, event.currentTarget)}
              >
                Look at the list…
              </Button>
            }
          >
            What this project sends has changed since the schedule was saved. The
            next run is refused until you look at the list and save again.
          </Notice>
        )}
        {missed !== null && <Notice tone="warning">{missed}</Notice>}
        {trayLine}
      </div>
      <ConfirmDialog
        open={confirmRemove}
        onClose={() => setConfirmRemove(false)}
        onConfirm={() => void removeSchedule()}
        title="Remove schedule?"
        message="The project will run only when you start it."
        confirmLabel="Remove"
        intent="warning"
      />
      {dialogElement}
    </Card>
  );
}
