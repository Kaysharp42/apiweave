import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Card } from "../molecules/Card";
import { Button } from "../atoms/Button";
import { SettingsLoadingCard } from "./SettingsLoadingCard";
import { Notice } from "../molecules/Notice";
import { SettingRow } from "../molecules/SettingRow";
import { SwitchRow } from "../molecules/SwitchRow";
import { TutorialCodeBlock } from "../molecules/TutorialCodeBlock";
import ButtonSelect from "../ButtonSelect";
import { AUTO_CHANNELS } from "@shared/browser/auto_channels";
import { INSTALL_FIREFOX_COMMAND } from "@shared/browser/playwright_version";
import { browser } from "../../utils/apiweaveClient";
import type { BrowserChannel } from "@shared/types/BrowserChannel";
import type { BrowserSettings } from "@shared/types/BrowserSettings";
import type { FirefoxInstallStatus } from "@shared/types/FirefoxInstallStatus";
import type { SelectOption } from "../../types";

const CHANNELS: readonly {
  readonly value: BrowserChannel;
  readonly label: string;
}[] = [
  { value: "chrome", label: "Google Chrome" },
  { value: "msedge", label: "Microsoft Edge" },
  { value: "chromium", label: "Playwright Chromium" },
  { value: "firefox", label: "Playwright Firefox" },
];

const NOT_INSTALLED_WARNING =
  "This browser did not start on this machine, so browser steps will fail. Choose another one, or Automatic.";
const NONE_FOUND_WARNING =
  "No supported browser was found. Install Google Chrome or Microsoft Edge to run browser steps.";
const FIREFOX_NOT_INSTALLED_WARNING =
  "Playwright Firefox did not start on this machine, so browser steps will fail. It is a separate download, about 120 MB: an ordinary Firefox cannot be used. Choose Install, or run the command below and then choose Check again.";
const FIREFOX_INSTALL_DESCRIPTION =
  "Downloads about 120 MB from Playwright's servers and uses about 310 MB of disk. The download tells them your operating system and Playwright version.";

function message(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function sameInstallStatus(
  current: FirefoxInstallStatus,
  next: FirefoxInstallStatus,
): boolean {
  if (current.state !== next.state) return false;
  if (current.state === "installing" && next.state === "installing") {
    return current.percent === next.percent;
  }
  if (current.state === "failed" && next.state === "failed") {
    return (
      current.message === next.message &&
      current.missingLibraries === next.missingLibraries
    );
  }
  return true;
}

function useFirefoxInstall(check: (force: boolean) => void) {
  const [status, setStatus] = useState<FirefoxInstallStatus>({
    state: "idle",
  });
  const installingRef = useRef(false);

  const apply = (next: FirefoxInstallStatus): void => {
    const wasInstalling = installingRef.current;
    installingRef.current = next.state === "installing";
    setStatus((current) =>
      sameInstallStatus(current, next) ? current : next,
    );
    if (wasInstalling && next.state === "idle") check(true);
  };

  useEffect(() => {
    let active = true;
    const unsubscribe = browser.onFirefoxInstallStatus((next) => {
      if (active) apply(next);
    });
    void browser.firefoxInstallStatus().then(
      (next) => {
        if (active) apply(next);
      },
      () => undefined,
    );
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const install = (): void => {
    void browser.installFirefox().then(apply, (cause: unknown) => {
      apply({ state: "failed", message: message(cause) });
    });
  };

  const cancel = (): void => {
    void browser.cancelFirefoxInstall().catch((cause: unknown) => {
      apply({ state: "failed", message: message(cause) });
    });
  };

  return { status, install, cancel };
}

function browserWarning(
  settings: BrowserSettings,
  installed: readonly BrowserChannel[] | null,
  installing: boolean,
  missingLibraries: boolean,
): string | null {
  if (installed === null) return null;
  if (settings.channel === undefined) {
    return AUTO_CHANNELS.some((channel) => installed.includes(channel))
      ? null
      : NONE_FOUND_WARNING;
  }
  if (installed.includes(settings.channel)) return null;
  if (settings.channel !== "firefox") return NOT_INSTALLED_WARNING;
  return installing || missingLibraries ? null : FIREFOX_NOT_INSTALLED_WARNING;
}

function FirefoxInstallControls({
  status,
  onInstall,
  onCancel,
}: {
  readonly status: FirefoxInstallStatus;
  readonly onInstall: () => void;
  readonly onCancel: () => void;
}) {
  if (status.state === "installing") {
    return (
      <Notice tone="info" live>
        <div className="flex items-center justify-between gap-3">
          <span>
            {status.percent >= 100
              ? "Unpacking and checking Firefox…"
              : `Downloading Firefox… ${status.percent}%`}
          </span>
          <Button variant="secondary" size="sm" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </Notice>
    );
  }
  return (
    <>
      <Notice tone="info">{FIREFOX_INSTALL_DESCRIPTION}</Notice>
      {status.state === "failed" && (
        <Notice tone="error" live>
          {status.message}
        </Notice>
      )}
      <div className="flex flex-wrap items-start gap-3">
        <Button variant="secondary" size="sm" onClick={onInstall}>
          Install
        </Button>
        <TutorialCodeBlock
          className="min-w-0 flex-1"
          example={{
            caption: "Install Playwright Firefox",
            language: "bash",
            code: INSTALL_FIREFOX_COMMAND,
          }}
        />
      </div>
    </>
  );
}

function missingLibrariesMessage(
  status: FirefoxInstallStatus,
  firefoxMissing: boolean,
): string | null {
  if (
    status.state !== "failed" ||
    status.missingLibraries !== true ||
    !firefoxMissing
  ) {
    return null;
  }
  return status.message;
}

function WarningNotice({ warning }: { readonly warning: string | null }) {
  if (warning === null) return null;
  return <Notice tone="warning">{warning}</Notice>;
}

function InstallControls({
  visible,
  status,
  onInstall,
  onCancel,
}: {
  readonly visible: boolean;
  readonly status: FirefoxInstallStatus;
  readonly onInstall: () => void;
  readonly onCancel: () => void;
}) {
  if (!visible) return null;
  return (
    <FirefoxInstallControls
      status={status}
      onInstall={onInstall}
      onCancel={onCancel}
    />
  );
}

function BrowserNotices({
  warning,
  firefoxMissing,
  status,
  onInstall,
  onCancel,
}: {
  readonly warning: string | null;
  readonly firefoxMissing: boolean;
  readonly status: FirefoxInstallStatus;
  readonly onInstall: () => void;
  readonly onCancel: () => void;
}) {
  const installing = status.state === "installing";
  const missing = missingLibrariesMessage(status, firefoxMissing);
  if (missing !== null) {
    return (
      <div className="space-y-2 px-4 py-3">
        <Notice tone="error" live>{missing}</Notice>
      </div>
    );
  }
  const controls = installing || (firefoxMissing && warning !== null);
  if (!controls && warning === null) return null;
  return (
    <div className="space-y-2 px-4 py-3">
      <WarningNotice warning={warning} />
      <InstallControls
        visible={controls}
        status={status}
        onInstall={onInstall}
        onCancel={onCancel}
      />
    </div>
  );
}

/**
 * Settings > Browser: which installed browser runs browser steps, and whether
 * its window shows. Per machine, saved as soon as it changes, through a
 * privileged bridge no agent can reach.
 */
export function BrowserSettingsPanel() {
  const [settings, setSettings] = useState<BrowserSettings | null>(null);
  // Null while the check runs: it starts each browser once, which takes a moment.
  const [installed, setInstalled] = useState<readonly BrowserChannel[] | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);

  const check = (force: boolean): void => {
    setInstalled(null);
    void browser
      .listInstalled(force)
      .then(setInstalled, () => setInstalled([]));
  };

  const install = useFirefoxInstall(check);

  useEffect(() => {
    void browser
      .getSettings()
      .then(setSettings, (cause: unknown) => setError(message(cause)));
    void browser.listInstalled().then(setInstalled, () => setInstalled([]));
  }, []);

  if (settings === null) {
    return (
      <SettingsLoadingCard
        title="Browser steps"
        label="Reading browser settings…"
        error={error}
      />
    );
  }

  const save = (next: BrowserSettings): void => {
    const previous = settings;
    setSettings(next);
    void browser.setSettings(next).then(
      (saved) => {
        setSettings(saved);
        toast.success("Browser settings saved");
      },
      (cause: unknown) => {
        setSettings(previous);
        toast.error(`Could not save browser settings — ${message(cause)}`);
      },
    );
  };

  const firstInstalled =
    installed === null
      ? null
      : CHANNELS.find(
          (channel) =>
            AUTO_CHANNELS.includes(channel.value) &&
            installed.includes(channel.value),
        );
  const automatic =
    installed === null
      ? "Automatic (checking which browsers are installed…)"
      : `Automatic${firstInstalled ? ` (${firstInstalled.label})` : " (none found)"}`;
  const firefoxMissing =
    settings.channel === "firefox" &&
    installed !== null &&
    !installed.includes("firefox");
  const warning = browserWarning(
    settings,
    installed,
    install.status.state === "installing",
    install.status.state === "failed" &&
      install.status.missingLibraries === true,
  );

  const browserOptions: SelectOption[] = [
    { value: "", label: automatic },
    ...CHANNELS.map((channel) => ({
      value: channel.value,
      label: `${channel.label}${
        installed !== null && !installed.includes(channel.value)
          ? " (not found)"
          : ""
      }`,
    })),
  ];

  return (
    <Card
      title="Browser steps"
      flush
      footer={
        <Button
          variant="secondary"
          size="sm"
          disabled={installed === null}
          loading={installed === null}
          onClick={() => check(true)}
        >
          Check again
        </Button>
      }
    >
      <div className="divide-y divide-border">
        <SettingRow
          title="Browser"
          description="Runs use a fresh, empty profile: your own browsing data, logins and extensions are never touched."
          control={
            <ButtonSelect
              label="Browser"
              options={browserOptions}
              value={settings.channel ?? ""}
              onChange={(value: string) => {
                const channel = CHANNELS.find(
                  (entry) => entry.value === value,
                )?.value;
                save(
                  channel === undefined
                    ? { showBrowser: settings.showBrowser }
                    : { ...settings, channel },
                );
              }}
              containerClass="w-96"
            />
          }
        />

        <BrowserNotices
          warning={warning}
          firefoxMissing={firefoxMissing}
          status={install.status}
          onInstall={install.install}
          onCancel={install.cancel}
        />

        <SwitchRow
          title="Show the browser during runs"
          description="Runs you start from the app open a visible window, so you can watch the steps. Runs an agent starts always stay hidden."
          checked={settings.showBrowser}
          onChange={(next) => save({ ...settings, showBrowser: next })}
        />
      </div>
    </Card>
  );
}
