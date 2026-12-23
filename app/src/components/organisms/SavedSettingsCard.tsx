import { toast } from "sonner";
import { RELEASE_SETTINGS } from "../../constants/releaseSettings";
import { WHATS_NEW_BUTTON_ID } from "../../constants/whatsNewButtonId";
import { useConfigureReleaseSetting } from "../../hooks/useConfigureReleaseSetting";
import useOnboardingStore from "../../stores/OnboardingStore";
import type { ReleaseSetting } from "../../types/ReleaseSetting";
import { Button } from "../atoms/Button";
import { Card } from "../molecules/Card";

const dismissId = (id: string): string => `saved-dismiss-${id}`;

interface SavedSettingsCardProps {
  /** The updater's own primary action is showing, so none of these is one. */
  readonly secondaryOnly: boolean;
}

/** New settings put off from What's new, until configured or dismissed. */
export function SavedSettingsCard({ secondaryOnly }: SavedSettingsCardProps) {
  const saved = useOnboardingStore((state) => state.onboarding?.savedSettings);
  const save = useOnboardingStore((state) => state.saveSettingForLater);
  const clear = useOnboardingStore((state) => state.clearSavedSetting);
  const configure = useConfigureReleaseSetting("Back to Updates");

  // An id whose setting has since been removed is neither listed nor counted.
  const settings = (saved ?? []).flatMap(
    (id) => RELEASE_SETTINGS.find((setting) => setting.id === id) ?? [],
  );
  if (settings.length === 0) return null;

  const dismiss = async (setting: ReleaseSetting, index: number) => {
    const neighbour = settings[index + 1] ?? settings[index - 1];
    await clear(setting.id);
    const now = useOnboardingStore.getState().onboarding?.savedSettings;
    if (now?.includes(setting.id)) return;
    document
      .getElementById(
        neighbour ? dismissId(neighbour.id) : WHATS_NEW_BUTTON_ID,
      )
      ?.focus();
    toast(`${setting.title} reminder dismissed`, {
      duration: 10_000,
      action: { label: "Undo", onClick: () => void save(setting.id) },
    });
  };

  return (
    <section aria-labelledby="saved-settings-heading">
      <h2
        id="saved-settings-heading"
        className="mb-3 text-heading font-semibold text-text-primary tabular-nums"
      >
        Saved for later ({settings.length})
      </h2>
      <Card flush className="pt-1">
        <ul className="divide-y divide-border">
          {settings.map((setting, index) => {
            const titleId = `saved-setting-${setting.id}`;
            const configureId = `saved-configure-${setting.id}`;
            return (
              <li
                key={setting.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
              >
                <div className="min-w-0 flex-1 basis-64">
                  <h3 id={titleId} className="flex items-baseline gap-2">
                    <span className="text-body font-semibold text-text-primary">
                      {setting.title}
                    </span>
                    <span className="font-mono text-xs text-text-secondary">
                      {setting.version}
                    </span>
                  </h3>
                  <p className="mt-0.5 max-w-[64ch] text-xs text-text-secondary">
                    {setting.description}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button
                    id={dismissId(setting.id)}
                    variant="secondary"
                    aria-describedby={titleId}
                    onClick={() => void dismiss(setting, index)}
                  >
                    Dismiss
                  </Button>
                  <Button
                    id={configureId}
                    variant={
                      index === 0 && !secondaryOnly ? "primary" : "secondary"
                    }
                    aria-describedby={titleId}
                    onClick={() => configure(setting, configureId)}
                  >
                    Configure now
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      </Card>
      <p className="mt-2 text-xs text-text-secondary">
        Dismiss removes the reminder. Your settings stay the same.
      </p>
    </section>
  );
}
