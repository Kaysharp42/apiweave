import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { STORAGE_LIMIT_CHOICES } from "@shared/constants/storageLimits";
import type { StorageDataKind } from "@shared/types/StorageDataKind";
import type { StorageSettings } from "@shared/types/StorageSettings";
import type { StorageUsage } from "@shared/types/StorageUsage";
import { Button } from "../atoms/Button";
import { Card } from "../molecules/Card";
import { ConfirmDialog } from "../molecules/ConfirmDialog";
import { Notice } from "../molecules/Notice";
import { SettingRow } from "../molecules/SettingRow";
import { SwitchRow } from "../molecules/SwitchRow";
import { SettingsLoadingCard } from "./SettingsLoadingCard";
import ButtonSelect from "../ButtonSelect";
import { storage } from "../../utils/apiweaveClient";
import useOnboardingStore from "../../stores/OnboardingStore";
import { formatSize } from "../../utils/formatNodeMetrics";

type SettingKey = keyof StorageSettings;
/** The settings chosen from a list; `keepFootage` is a switch. */
type LimitKey = Exclude<SettingKey, "keepFootage">;

const number = (value: number): string => value.toLocaleString("en-US");

const counted = (count: number, noun: string): string =>
  `${number(count)} ${noun}${count === 1 ? "" : "s"}`;

const size = (bytes: number): string => formatSize(bytes) ?? "0 B";

const days = (value: number | null): string =>
  value === null ? "Never" : `${value} days`;

const LIMITS: readonly {
  readonly key: LimitKey;
  readonly title: string;
  readonly description: string;
  readonly label: (value: number | null) => string;
}[] = [
  {
    key: "runsPerWorkflow",
    title: "Runs kept per workflow",
    description:
      "Older runs are deleted. A data-driven or load run counts as one.",
    label: (value) => `${value} runs`,
  },
  {
    key: "runMaxAgeDays",
    title: "Delete runs older than",
    description: "Finished runs past this age are deleted with their results.",
    label: days,
  },
  {
    key: "passedScreenshotRuns",
    title: "Screenshots of passed steps",
    description:
      "Kept for the newest runs of each workflow. Failed steps keep theirs as long as the run is kept.",
    label: (value) =>
      value === null ? "All kept runs" : value === 0 ? "None" : `Last ${value} runs`,
  },
  {
    key: "backupMaxAgeDays",
    title: "Delete backups after",
    description: "Copies of the database saved before an upgrade.",
    label: days,
  },
  {
    key: "logMaxAgeDays",
    title: "Delete logs after",
    description: "The app's log files.",
    label: days,
  },
];

/** What a confirmation and a toast call each kind's items. */
const NOUNS: Readonly<Record<StorageDataKind, string>> = {
  runs: "run",
  screenshots: "screenshot",
  footage: "video clip",
  backups: "backup",
  logs: "log file",
};

const KINDS: readonly {
  readonly kind: StorageDataKind;
  readonly title: string;
  readonly button: string;
  readonly question: string;
  readonly warning: (amount: string) => string;
}[] = [
  {
    kind: "runs",
    title: "Run history",
    button: "Clear runs",
    question: "Clear run history?",
    warning: (amount) =>
      `This deletes ${amount} and their screenshots and video clips, in every workspace. Runs in progress are kept.`,
  },
  {
    kind: "screenshots",
    title: "Screenshots",
    button: "Clear screenshots",
    question: "Clear screenshots?",
    warning: (amount) => `This deletes ${amount}. The runs stay.`,
  },
  {
    kind: "footage",
    title: "Videos",
    button: "Clear videos",
    question: "Clear videos?",
    warning: (amount) =>
      `This deletes ${amount}. The runs stay, and watching one shows its screenshots instead.`,
  },
  {
    kind: "backups",
    title: "Backups",
    button: "Delete backups",
    question: "Delete backups?",
    warning: (amount) =>
      `This deletes ${amount}. You can no longer go back to the version before the last database upgrade.`,
  },
  {
    kind: "logs",
    title: "Logs",
    button: "Clear logs",
    question: "Clear logs?",
    warning: (amount) => `This deletes ${amount}. Today's log is kept.`,
  },
];

interface Confirmation {
  readonly title: string;
  readonly message: string;
  readonly confirmLabel: string;
  readonly run: () => void;
}

const NOTHING_ASKED: Confirmation = {
  title: "",
  message: "",
  confirmLabel: "",
  run: () => {},
};

function message(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/** The change or deletion in flight; every control waits for it. */
type Busy = SettingKey | StorageDataKind | "compact" | null;

function LimitsCard({
  settings,
  busy,
  onChange,
}: {
  readonly settings: StorageSettings;
  readonly busy: Busy;
  readonly onChange: (key: SettingKey, next: StorageSettings) => void;
}) {
  return (
    <Card title="Limits" flush>
      <div className="divide-y divide-border">
        {LIMITS.map(({ key, title, description, label }) => (
          <SettingRow
            key={key}
            title={title}
            description={description}
            control={
              <ButtonSelect
                label={title}
                containerClass="w-40"
                options={STORAGE_LIMIT_CHOICES[key].map((choice) => ({
                  value: String(choice),
                  label: label(choice),
                }))}
                value={String(settings[key])}
                loading={busy === key}
                disabled={busy !== null && busy !== key}
                onChange={(value: string) => {
                  const choice = STORAGE_LIMIT_CHOICES[key].find(
                    (entry) => String(entry) === value,
                  );
                  if (choice === undefined || choice === settings[key]) return;
                  onChange(key, { ...settings, [key]: choice });
                }}
              />
            }
          />
        ))}
        <SwitchRow
          title="Moving video of browser steps"
          description="Kept for each workflow's last run and last passing run. Other runs show screenshots when you watch them."
          checked={settings.keepFootage}
          disabled={busy !== null}
          onChange={(keepFootage) => onChange("keepFootage", { ...settings, keepFootage })}
        />
      </div>
    </Card>
  );
}

function SpaceUsedCard({
  usage,
  busy,
  onAsk,
  onPurge,
  onCompact,
}: {
  readonly usage: StorageUsage;
  readonly busy: Busy;
  readonly onAsk: (confirmation: Confirmation) => void;
  readonly onPurge: (kind: StorageDataKind, title: string) => void;
  readonly onCompact: () => void;
}) {
  return (
    <Card title="Space used" flush>
      <div className="divide-y divide-border">
        {KINDS.map(({ kind, title, button, question, warning }) => {
          const { count, bytes } = usage[kind];
          const items = counted(count, NOUNS[kind]);
          return (
            <SettingRow
              key={kind}
              title={title}
              description={`${size(bytes)} · ${items}`}
              control={
                <Button
                  size="sm"
                  variant="secondary"
                  intent="error"
                  loading={busy === kind}
                  disabled={count === 0 || busy !== null}
                  onClick={() =>
                    onAsk({
                      title: question,
                      message: `${warning(`${items} (${size(bytes)})`)} This can't be undone.`,
                      confirmLabel: button,
                      run: () => onPurge(kind, title),
                    })
                  }
                >
                  {button}
                </Button>
              }
            />
          );
        })}
        <SettingRow
          title="Free space in the database"
          description={`${size(usage.freeBytes)} · compacting returns it to the disk and deletes nothing`}
          control={
            <Button
              size="sm"
              variant="secondary"
              loading={busy === "compact"}
              disabled={usage.freeBytes === 0 || busy !== null}
              onClick={onCompact}
            >
              Compact now
            </Button>
          }
        />
      </div>
    </Card>
  );
}

function useStorageUsage() {
  const [usage, setUsage] = useState<StorageUsage | null>(null);
  const [usageError, setUsageError] = useState<string | null>(null);
  // Measuring takes a moment, so an older answer can land after a newer one.
  const usageRequest = useRef(0);

  const loadUsage = async (): Promise<void> => {
    const request = ++usageRequest.current;
    setUsageError(null);
    try {
      const next = await storage.usage();
      if (request === usageRequest.current) setUsage(next);
    } catch (cause) {
      if (request !== usageRequest.current) return;
      setUsage(null);
      setUsageError(message(cause));
    }
  };

  return { usage, usageError, loadUsage };
}

/** What a preview says would go, as "214 runs and 1,020 screenshots"; null for nothing. */
function describePreview(preview: Readonly<Record<StorageDataKind, number>>): string | null {
  const amounts = KINDS.filter(({ kind }) => preview[kind] > 0).map(({ kind }) =>
    counted(preview[kind], NOUNS[kind]),
  );
  return amounts.length === 0 ? null : new Intl.ListFormat("en").format(amounts);
}

/**
 * Settings > Storage: how long run history, screenshots, videos, backups and logs are
 * kept, what they take up now, and deleting them. Main does the deleting; this
 * asks before anything goes.
 */
export function StorageSettingsPanel() {
  const [settings, setSettings] = useState<StorageSettings | null>(null);
  const { usage, usageError, loadUsage } = useStorageUsage();
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [confirmation, setConfirmation] = useState<Confirmation>(NOTHING_ASKED);
  // Apart from the question itself, so its words stay while the dialog fades out.
  const [asking, setAsking] = useState(false);
  const available = storage.isAvailable();

  const loadSettings = (): void => {
    setSettingsError(null);
    void storage
      .getSettings()
      .then(setSettings, (cause: unknown) => setSettingsError(message(cause)));
  };

  useEffect(() => {
    if (!available) return;
    loadSettings();
    void loadUsage();
    // Once, on open.
  }, []);

  if (!available) {
    return (
      <Notice tone="warning">
        These settings are only available in the desktop app.
      </Notice>
    );
  }

  const ask = (next: Confirmation): void => {
    setConfirmation(next);
    setAsking(true);
  };

  const save = async (next: StorageSettings): Promise<void> => {
    try {
      setSettings(await storage.saveSettings(next));
      toast.success("Storage settings saved");
      void useOnboardingStore.getState().clearSavedSetting("storage.retention");
    } catch (cause) {
      toast.error(`Could not save storage settings — ${message(cause)}`);
    }
    await loadUsage();
  };

  const change = async (key: SettingKey, next: StorageSettings): Promise<void> => {
    setBusy(key);
    try {
      const deleted = describePreview(await storage.preview(next));
      if (deleted === null) {
        await save(next);
      } else {
        ask({
          title: "Delete old data?",
          message: `This deletes ${deleted} now. This can't be undone.`,
          confirmLabel: "Save and delete",
          run: () => {
            setBusy(key);
            void save(next).finally(() => setBusy(null));
          },
        });
      }
    } catch (cause) {
      toast.error(`Could not save storage settings — ${message(cause)}`);
    } finally {
      setBusy(null);
    }
  };

  /** Deletes or compacts, says how it went, and measures again. */
  const reclaim = async (key: Busy, failure: string, work: () => Promise<string>): Promise<void> => {
    setBusy(key);
    try {
      toast.success(await work());
    } catch (cause) {
      toast.error(`${failure} — ${message(cause)}`);
    }
    await loadUsage();
    setBusy(null);
  };

  const purge = (kind: StorageDataKind, title: string): Promise<void> =>
    reclaim(kind, `Could not clear ${title.toLowerCase()}`, async () => {
      const { deleted } = await storage.purge(kind);
      return `${counted(deleted, NOUNS[kind])} deleted`;
    });

  const compact = (): Promise<void> =>
    reclaim("compact", "Could not compact the database", async () => {
      const { freedBytes } = await storage.compact();
      return `Freed ${size(freedBytes)}`;
    });

  const retry = (load: () => void) => (
    <Button size="sm" variant="secondary" onClick={load}>
      Retry
    </Button>
  );

  return (
    <div className="space-y-4">
      {settingsError !== null ? (
        <Notice tone="error" action={retry(loadSettings)}>
          {settingsError}
        </Notice>
      ) : settings === null ? (
        <SettingsLoadingCard title="Limits" label="Reading storage settings…" error={null} />
      ) : (
        <LimitsCard
          settings={settings}
          busy={busy}
          onChange={(key, next) => void change(key, next)}
        />
      )}

      {usageError !== null ? (
        <Notice tone="error" action={retry(() => void loadUsage())}>
          {usageError}
        </Notice>
      ) : usage === null ? (
        <SettingsLoadingCard title="Space used" label="Measuring…" error={null} />
      ) : (
        <SpaceUsedCard
          usage={usage}
          busy={busy}
          onAsk={ask}
          onPurge={(kind, title) => void purge(kind, title)}
          onCompact={() => void compact()}
        />
      )}

      <ConfirmDialog
        open={asking}
        onClose={() => setAsking(false)}
        onConfirm={confirmation.run}
        title={confirmation.title}
        message={confirmation.message}
        confirmLabel={confirmation.confirmLabel}
      />
    </div>
  );
}
