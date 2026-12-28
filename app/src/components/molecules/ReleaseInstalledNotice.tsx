import { X } from "lucide-react";
import { useNavigate, useParams } from "react-router";
import { RELEASE_SETTINGS } from "../../constants/releaseSettings";
import useOnboardingStore from "../../stores/OnboardingStore";
import { isInReleaseRange } from "../../utils/releaseRange";
import { Button } from "../atoms/Button";
import { IconButton } from "../atoms/IconButton";
import { offers } from "../../utils/offers";
import { appName } from "@shared/utils/appName";

interface ReleaseInstalledNoticeProps {
  /** After the close button removed the notice, for the page to place focus. */
  readonly onDismiss?: () => void;
}

/** Home's one quiet row after an upgrade. It never takes focus or announces itself. */
export function ReleaseInstalledNotice({
  onDismiss,
}: ReleaseInstalledNoticeProps) {
  const release = useOnboardingStore((state) => state.onboarding?.release);
  const dismiss = useOnboardingStore((state) => state.dismissReleaseNotice);
  const navigate = useNavigate();
  const { orgSlug = "personal", workspaceSlug = "personal" } = useParams();
  if (!release?.noticeVisible || !offers("updates")) return null;
  // After a downgrade the notice waits for the version it names to return.
  const running = import.meta.env.VITE_APP_VERSION;
  if (running !== undefined && release.to !== running) return null;

  const count = RELEASE_SETTINGS.filter((setting) =>
    isInReleaseRange(setting.version, release),
  ).length;

  return (
    <section
      aria-label="Update installed"
      className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-(--aw-radius-lg) bg-surface-raised py-1.5 pr-2 pl-4 shadow-lit"
    >
      <p className="text-body font-medium text-text-primary tabular-nums">
        {appName()} {release.to} installed
      </p>
      {count > 0 && (
        <p className="text-xs text-text-secondary tabular-nums">
          {count === 1 ? "1 new setting" : `${count} new settings`}
        </p>
      )}
      <div className="ml-auto flex items-center gap-1">
        <Button
          variant="secondary"
          size="sm"
          onClick={() =>
            navigate(
              `/${orgSlug}/${workspaceSlug}/settings/updates/whats-new`,
            )
          }
        >
          What&apos;s new
        </Button>
        <IconButton
          tooltip="Dismiss update notice"
          onClick={() => void dismiss().then(onDismiss)}
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </IconButton>
      </div>
    </section>
  );
}
