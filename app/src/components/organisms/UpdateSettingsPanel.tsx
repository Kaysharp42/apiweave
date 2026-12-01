import { Download, ExternalLink, RefreshCw } from "lucide-react";
import { Button } from "../atoms/Button";
import { Card } from "../molecules/Card";
import { KeyValueList } from "../molecules/KeyValueList";
import { Notice } from "../molecules/Notice";
import { Segmented } from "../molecules/Segmented";
import { SettingRow } from "../molecules/SettingRow";
import { useUpdateStatus } from "../../contexts/UpdateStatusContext";
import type { KeyValueItem } from "../../types";
import type { UpdatePolicy, UpdateState } from "@shared/types/UpdateStatus";

function statusLine(
  state: UpdateState,
  currentVersion: string,
  latestVersion: string | null,
): string {
  switch (state) {
    case "checking":
      return "Checking for updates…";
    case "downloading":
      return `Downloading v${latestVersion}…`;
    case "downloaded":
      return `v${latestVersion} is ready to install.`;
    case "available":
      return `v${latestVersion} is available.`;
    case "not-available":
      return `You're up to date (v${currentVersion}).`;
    case "error":
      return "Couldn't check for updates.";
    default:
      return `Running v${currentVersion}.`;
  }
}

/** Coarse relative time — the point is "the check ran recently", not precision. */
function lastCheckedValue(at: number | null): string | null {
  if (at === null) return null;
  const seconds = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

interface PolicyOption {
  readonly value: UpdatePolicy;
  readonly label: string;
  readonly description: string;
  /** False on platforms that can't install an update themselves. */
  readonly needsAutoInstall: boolean;
}

const POLICY_OPTIONS: readonly PolicyOption[] = [
  {
    value: "automatic",
    label: "Automatic",
    description:
      "Download new versions in the background and install them when you quit.",
    needsAutoInstall: true,
  },
  {
    value: "notify",
    label: "Notify me",
    description: "Check on launch, but only download when you say so.",
    needsAutoInstall: false,
  },
  {
    value: "manual",
    label: "Manual only",
    description: "Never check on its own. Use the button below.",
    needsAutoInstall: false,
  },
];

const PLATFORM_NOTE =
  "This platform installs updates from GitHub Releases by hand — the app can only tell you one exists.";

// OS code signing depends on release secrets; the Ed25519 signature check runs
// on every platform regardless, and is the gate that runs before a download can
// install. Approval stays the default so a person still chooses when new code
// runs.
const VERIFICATION_NOTE =
  "Every update is verified against the signing key built into this app. " +
  "“Notify me” stays the default so you approve each version before it runs.";

/** Hidden once a download has finished (nothing left to check for) or is in
 * flight (a fresh check would repaint the progress bar out from under the
 * user — see UpdateManager.check()'s matching guard). */
function canCheckManually(state: UpdateState): boolean {
  return state !== "downloaded" && state !== "downloading";
}

interface ActionRowProps {
  readonly state: UpdateState;
  readonly latestVersion: string | null;
  readonly supportsAutoInstall: boolean;
  readonly checking: boolean;
  readonly isAvailable: boolean;
  readonly onRestart: () => void;
  readonly onDownload: () => void;
  readonly onCheck: () => void;
  readonly onOpenRelease: () => void;
}

function ActionRow({
  state,
  latestVersion,
  supportsAutoInstall,
  checking,
  isAvailable,
  onRestart,
  onDownload,
  onCheck,
  onOpenRelease,
}: ActionRowProps) {
  const icon = <RefreshCw className="h-3.5 w-3.5" />;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {state === "downloaded" && (
        <Button variant="primary" onClick={onRestart} icon={icon}>
          Restart &amp; install
        </Button>
      )}

      {state === "available" && supportsAutoInstall && (
        <Button
          variant="primary"
          onClick={onDownload}
          icon={<Download className="h-3.5 w-3.5" />}
        >
          Download v{latestVersion}
        </Button>
      )}

      {canCheckManually(state) && (
        <Button
          variant="secondary"
          onClick={onCheck}
          loading={checking || state === "checking"}
          disabled={!isAvailable}
          icon={icon}
        >
          Check for updates
        </Button>
      )}

      {(state === "available" || state === "error") && (
        <Button
          variant="ghost"
          onClick={onOpenRelease}
          icon={
            supportsAutoInstall ? (
              <ExternalLink className="h-3.5 w-3.5" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )
          }
        >
          Open release page
        </Button>
      )}
    </div>
  );
}

export function UpdateSettingsPanel() {
  const {
    status,
    checking,
    checkNow,
    download,
    setPolicy,
    restartAndInstall,
    openReleasePage,
    openLogFile,
    isAvailable,
  } = useUpdateStatus();

  const state = status?.state ?? "idle";
  const currentVersion = status?.currentVersion ?? "0.0.0";
  const latestVersion = status?.latestVersion ?? null;
  const supportsAutoInstall = status?.supportsAutoInstall ?? false;
  const policy = status?.policy ?? "notify";
  const lastChecked = lastCheckedValue(status?.lastCheckedAt ?? null);
  const error =
    status?.error !== null && status?.error !== undefined && status.error !== ""
      ? status.error
      : null;

  // "Automatic" has nothing to automate where the app can't install its own
  // update — on those platforms the real choice is only whether it checks.
  const policyOptions = POLICY_OPTIONS.filter(
    (option) => supportsAutoInstall || !option.needsAutoInstall,
  );
  const selectedOption = policyOptions.find((option) => option.value === policy);

  const versionItems: KeyValueItem[] = [
    { label: "Installed", value: `v${currentVersion}` },
    ...(latestVersion !== null
      ? [{ label: "Latest", value: `v${latestVersion}` }]
      : []),
    ...(lastChecked !== null
      ? [{ label: "Last checked", value: lastChecked }]
      : []),
  ];

  return (
    <div className="space-y-4">
      {!isAvailable && (
        <Notice tone="warning">
          Update checks are only available in the desktop app.
        </Notice>
      )}

      <Card
        title="This version"
        description={statusLine(state, currentVersion, latestVersion)}
        flush
        footer={
          <>
            <ActionRow
              state={state}
              latestVersion={latestVersion}
              supportsAutoInstall={supportsAutoInstall}
              checking={checking}
              isAvailable={isAvailable}
              onRestart={restartAndInstall}
              onDownload={() => void download()}
              onCheck={() => void checkNow()}
              onOpenRelease={() => void openReleasePage()}
            />
            {isAvailable && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void openLogFile()}
              >
                Show update log
              </Button>
            )}
          </>
        }
      >
        <KeyValueList items={versionItems} />
        {state === "downloading" && (
          <div className="px-4 pt-2 pb-3">
            <div
              role="progressbar"
              aria-label="Download progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={status?.downloadProgressPercent ?? 0}
              className="h-1.5 w-full overflow-hidden rounded-full bg-well shadow-inset"
            >
              <div
                className="h-full rounded-full bg-(--aw-primary) transition-[width]"
                style={{
                  width: `${status?.downloadProgressPercent ?? 0}%`,
                }}
              />
            </div>
          </div>
        )}
        {error !== null && (
          <div className="px-4 pt-2 pb-3">
            <Notice tone="error">{error}</Notice>
          </div>
        )}
      </Card>

      <Card title="Update behaviour" flush>
        <SettingRow
          block
          title="When a new version exists"
          description={
            selectedOption?.description !== undefined
              ? selectedOption.description
              : "Choose how the app handles a new version."
          }
          control={
            <Segmented
              options={policyOptions}
              value={policy}
              onChange={(next) => void setPolicy(next)}
              ariaLabel="When a new version exists"
              disabled={!isAvailable}
            />
          }
        />
        <p className="px-4 pb-3 text-xs text-text-secondary">
          {supportsAutoInstall ? VERIFICATION_NOTE : PLATFORM_NOTE}
        </p>
      </Card>
    </div>
  );
}
