import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "../atoms/Button";
import { Toggle } from "../atoms/Toggle";
import { ActionMenu } from "../molecules/ActionMenu";
import { Card } from "../molecules/Card";
import { ConfirmDialog } from "../molecules/ConfirmDialog";
import { Notice } from "../molecules/Notice";
import { useProjectSchedule } from "../../hooks/useProjectSchedule";
import { desktop } from "../../utils/apiweaveClient";
import { missedText, nextText, timingText } from "../../utils/scheduleText";
import type { ScopedEnvironment } from "../../types";

interface ProjectScheduleCardProps {
  readonly workspaceId: string;
  readonly projectId: string;
  readonly environments: readonly ScopedEnvironment[];
  readonly environmentsLoaded: boolean;
  readonly backgroundHref: string;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

/** The project's schedule: its timing, next run, missed time and the controls for it. */
export function ProjectScheduleCard({
  workspaceId,
  projectId,
  environments,
  environmentsLoaded,
  backgroundHref,
}: ProjectScheduleCardProps) {
  const { schedule, loaded, save, remove } = useProjectSchedule(workspaceId, projectId);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [tray, setTray] = useState<{ off: boolean; link: boolean } | null>(null);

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
    } catch (error) {
      toast.error(errorMessage(error, "Failed to remove the schedule"));
    }
  };

  const trayLine =
    tray?.off === true ? (
      <p className="text-xs text-text-secondary">
        Runs only while APIWeave is open.{" "}
        {tray.link && (
          <Link className="link" to={backgroundHref}>
            Keep it in the tray
          </Link>
        )}
      </p>
    ) : null;

  if (schedule === null) {
    return (
      <Card title="Schedule">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-body text-text-secondary">This project runs only when you start it.</p>
            <Button
              variant="secondary"
              size="sm"
              aria-haspopup="dialog"
              aria-expanded={dialogOpen}
              onClick={() => setDialogOpen(true)}
            >
              Schedule…
            </Button>
          </div>
        </div>
      </Card>
    );
  }

  const environmentName = !environmentsLoaded
    ? null
    : schedule.environmentId === null
      ? "No environment"
      : (environments.find((environment) => environment.environmentId === schedule.environmentId)?.name ?? null);
  const environmentGone = environmentsLoaded && schedule.environmentId !== null && environmentName === null;
  const timing =
    environmentName === null
      ? timingText(schedule.timing)
      : `${timingText(schedule.timing)} · ${environmentName}`;
  const next =
    schedule.enabled && schedule.nextAt !== null ? nextText(schedule.nextAt, new Date()) : "Off";
  const missed = missedText(schedule.missed);

  return (
    <Card title="Schedule">
      <div className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-body text-text-primary">{timing}</p>
            <p className="text-xs text-text-secondary">{next}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Toggle
              label="On"
              checked={schedule.enabled}
              onChange={(event) => {
                if (event.target.checked) setDialogOpen(true);
                else void switchOff();
              }}
            />
            <Button
              variant="secondary"
              size="sm"
              aria-haspopup="dialog"
              aria-expanded={dialogOpen}
              onClick={() => setDialogOpen(true)}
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
        {environmentGone && <Notice tone="warning">Its environment was deleted. Choose another one.</Notice>}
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
    </Card>
  );
}
