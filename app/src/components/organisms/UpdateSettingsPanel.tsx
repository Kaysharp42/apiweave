import { Download, ExternalLink, RefreshCw } from "lucide-react";
import { useNavigate, useParams } from "react-router";
import { Button } from "../atoms/Button";
import { Card } from "../molecules/Card";
import { KeyValueList } from "../molecules/KeyValueList";
import { Notice } from "../molecules/Notice";
import { Segmented } from "../molecules/Segmented";
import { SettingRow } from "../molecules/SettingRow";
import { SavedSettingsCard } from "./SavedSettingsCard";
import { WHATS_NEW_BUTTON_ID } from "../../constants/whatsNewButtonId";
import { useUpdateStatus } from "../../contexts/UpdateStatusContext";
import { useReturnFocus } from "../../hooks/useReturnFocus";
import type { KeyValueItem } from "../../types";
import type {
  UpdatePolicy,
  UpdateState,
  UpdateStatus,
} from "@shared/types/UpdateStatus";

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
  readonly onWhatsNew: () => void;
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
  onWhatsNew,
}: ActionRowProps) {
  const icon = <RefreshCw className="h-3.5 w-3.5" />;
  return (
    <>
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

      <Button id={WHATS_NEW_BUTTON_ID} variant="secondary" onClick={onWhatsNew}>
        What&apos;s new
      </Button>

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
    </>
  );
}

/** What the panel reads while no status has arrived. */
const IDLE_STATUS: UpdateStatus = {
  state: "idle",
  currentVersion: "0.0.0",
  latestVersion: null,
  releaseUrl: null,
  downloadProgressPercent: null,
  supportsAutoInstall: false,
  policy: "notify",
  lastCheckedAt: null,
  error: null,
};

function versionItemsOf(
  currentVersion: string,
  latestVersion: string | null,
  lastChecked: string | null,
): KeyValueItem[] {
  return [
    { label: "Installed", value: `v${currentVersion}` },
    ...(latestVersion !== null
      ? [{ label: "Latest", value: `v${latestVersion}` }]
      : []),
    ...(lastChecked !== null
      ? [{ label: "Last checked", value: lastChecked }]
      : []),
  ];
}

/** What the panel shows, with the idle status standing in for a missing one. */
function describeUpdate(status: UpdateStatus | null) {
  const current = { ...IDLE_STATUS, ...status };
  return {
    state: current.state,
    currentVersion: current.currentVersion,
    latestVersion: current.latestVersion,
    versionItems: versionItemsOf(
      current.currentVersion,
      current.latestVersion,
      lastCheckedValue(current.lastCheckedAt),
    ),
    supportsAutoInstall: current.supportsAutoInstall,
    policy: current.policy,
    progress: current.downloadProgressPercent ?? 0,
    error: current.error ? current.error : null,
  };
}

type UpdateView = ReturnType<typeof describeUpdate>;

function DownloadProgress({ percent }: { percent: number }) {
  return (
    <div className="px-4 pt-2 pb-3">
      <div
        role="progressbar"
        aria-label="Download progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-1.5 w-full overflow-hidden rounded-full bg-well shadow-inset"
      >
        <div
          className="h-full rounded-full bg-(--aw-primary) transition-[width]"
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

function VersionCard({ view }: { view: UpdateView }) {
  const {
    checking,
    checkNow,
    download,
    restartAndInstall,
    openReleasePage,
    openLogFile,
    isAvailable,
  } = useUpdateStatus();
  const { state, latestVersion, supportsAutoInstall } = view;
  const navigate = useNavigate();
  const { orgSlug = "personal", workspaceSlug = "personal" } = useParams();

  return (
    <Card
      title="This version"
      description={statusLine(state, view.currentVersion, latestVersion)}
      flush
      footer={
        // One wrapping row for every button, so a narrow window breaks it
        // between buttons.
        <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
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
            onWhatsNew={() =>
              navigate(
                `/${orgSlug}/${workspaceSlug}/settings/updates/whats-new`,
              )
            }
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
        </div>
      }
    >
      <KeyValueList items={view.versionItems} />
      {state === "downloading" && <DownloadProgress percent={view.progress} />}
      {view.error !== null && (
        <div className="px-4 pt-2 pb-3">
          <Notice tone="error">{view.error}</Notice>
        </div>
      )}
    </Card>
  );
}

function BehaviourCard({ view }: { view: UpdateView }) {
  const { setPolicy, isAvailable } = useUpdateStatus();
  const { supportsAutoInstall, policy } = view;

  // "Automatic" has nothing to automate where the app can't install its own
  // update — on those platforms the real choice is only whether it checks.
  const policyOptions = POLICY_OPTIONS.filter(
    (option) => supportsAutoInstall || !option.needsAutoInstall,
  );
  const selectedOption = policyOptions.find(
    (option) => option.value === policy,
  );

  return (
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
  );
}

export function UpdateSettingsPanel() {
  const { status, isAvailable } = useUpdateStatus();
  const view = describeUpdate(status);
  // A reminder cleared by a save leaves no button to return to.
  useReturnFocus(WHATS_NEW_BUTTON_ID);
  const updaterHasPrimary =
    view.state === "downloaded" ||
    (view.state === "available" && view.supportsAutoInstall);

  return (
    <div className="space-y-4">
      {!isAvailable && (
        <Notice tone="warning">
          Update checks are only available in the desktop app.
        </Notice>
      )}
      <VersionCard view={view} />
      <SavedSettingsCard secondaryOnly={updaterHasPrimary} />
      <BehaviourCard view={view} />
    </div>
  );
}
