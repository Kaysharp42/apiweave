import { useState } from "react";
import { RELEASE_SETTINGS } from "../../constants/releaseSettings";
import { useConfigureReleaseSetting } from "../../hooks/useConfigureReleaseSetting";
import useOnboardingStore from "../../stores/OnboardingStore";
import type { ReleaseSetting } from "../../types/ReleaseSetting";
import { Button } from "../atoms/Button";
import { Card } from "../molecules/Card";

/** The settings an upgrade added, each to configure now or save for later. */
export function ReleaseNewSettings({
  settings,
}: {
  readonly settings: readonly ReleaseSetting[];
}) {
  const saved = useOnboardingStore((state) => state.onboarding?.savedSettings);
  const save = useOnboardingStore((state) => state.saveSettingForLater);
  const clear = useOnboardingStore((state) => state.clearSavedSetting);
  const configure = useConfigureReleaseSetting("Back to What's new");
  const [announcement, setAnnouncement] = useState("");

  const toggleSaved = async (setting: ReleaseSetting, isSaved: boolean) => {
    await (isSaved ? clear(setting.id) : save(setting.id));
    const now =
      useOnboardingStore.getState().onboarding?.savedSettings ?? [];
    if (now.includes(setting.id) === isSaved) return;
    const count = RELEASE_SETTINGS.filter(({ id }) => now.includes(id)).length;
    setAnnouncement(
      `${setting.title} ${isSaved ? "removed from" : "added to"} Saved for later. ${count} saved.`,
    );
  };

  return (
    <section aria-labelledby="release-settings-heading">
      <h2
        id="release-settings-heading"
        className="text-heading font-semibold text-text-primary"
      >
        New settings
      </h2>
      <p className="mt-1 mb-3 text-xs text-text-secondary">
        Later saves a reminder in Settings › Updates.
      </p>
      <div className="space-y-4">
        {settings.map((setting, index) => {
          const isSaved = saved?.includes(setting.id) ?? false;
          const titleId = `release-setting-${setting.id}`;
          const configureId = `configure-${setting.id}`;
          return (
            <Card key={setting.id}>
              <div className="@container">
                <div className="flex flex-col items-start gap-3 @xl:flex-row @xl:justify-between">
                  <div className="min-w-0 flex-1">
                    <h3
                      id={titleId}
                      className="text-heading font-semibold text-text-primary"
                    >
                      {setting.title}
                    </h3>
                    <p className="mt-1 max-w-[64ch] text-body text-text-secondary">
                      {setting.description}
                    </p>
                    <p className="mt-2 max-w-[64ch] text-body font-medium text-text-primary">
                      {setting.change}
                    </p>
                  </div>
                  {/* A fixed width, so saving does not rewrap the text beside it. */}
                  <div className="flex w-44 shrink-0 flex-col items-start gap-1 @xl:items-center">
                    <Button
                      id={configureId}
                      variant={index === 0 ? "primary" : "secondary"}
                      aria-describedby={titleId}
                      onClick={() => configure(setting, configureId)}
                    >
                      Configure now
                    </Button>
                    <div className="flex items-center gap-1 text-xs text-text-secondary">
                      {isSaved && (
                        <>
                          <span>Saved for later</span>
                          <span aria-hidden="true">·</span>
                        </>
                      )}
                      {/* One button for both, so focus stays put when it flips. */}
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-describedby={titleId}
                        onClick={() => void toggleSaved(setting, isSaved)}
                      >
                        {isSaved ? "Undo" : "Later"}
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            </Card>
          );
        })}
      </div>
      <p role="status" className="sr-only">
        {announcement}
      </p>
    </section>
  );
}
