import { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { useNavigate, useParams } from "react-router";
import changelog from "../../../CHANGELOG.md?raw";
import { Button } from "../components/atoms/Button";
import { PageColumn } from "../components/layout/PageColumn";
import { PageTitle } from "../components/layout/PageTitle";
import { Notice } from "../components/molecules/Notice";
import { ReleaseChangeList } from "../components/organisms/ReleaseChangeList";
import { ReleaseNewSettings } from "../components/organisms/ReleaseNewSettings";
import { ReleaseSecurityCard } from "../components/organisms/ReleaseSecurityCard";
import { RELEASE_SETTINGS } from "../constants/releaseSettings";
import { WHATS_NEW_BUTTON_ID } from "../constants/whatsNewButtonId";
import { useReturnFocus } from "../hooks/useReturnFocus";
import useOnboardingStore from "../stores/OnboardingStore";
import type { ReleaseNotes } from "../types/ReleaseNotes";
import { parseReleaseNotes, releasesBetween } from "../utils/releaseNotes";
import { isInReleaseRange } from "../utils/releaseRange";
import { noDragStyle } from "../utils/windowDragStyles";

const RELEASES = parseReleaseNotes(changelog);
const SECURITY = "Security";
/** The disclosure key of the security card; category keys hold a slash. */
const SECURITY_KEY = "security";
const PROJECT_CHANGELOG =
  "https://github.com/Kaysharp42/apiweave/blob/main/CHANGELOG.md";

// What was open survives a trip to a setting and back; it is not persisted.
const remembered: { all: boolean; open: ReadonlySet<string> } = {
  all: false,
  open: new Set(),
};

/** The upgrade's security notices are in their own card, so their rows go. */
function withoutSecurity(release: ReleaseNotes): ReleaseNotes {
  return {
    ...release,
    categories: release.categories.filter(({ name }) => name !== SECURITY),
  };
}

function securityNoticesOf(releases: readonly ReleaseNotes[]) {
  return releases.flatMap(({ version, categories }) =>
    categories
      .filter(({ name }) => name === SECURITY)
      .flatMap(({ items }) => items.map((item) => ({ version, item }))),
  );
}

export function WhatsNewPage() {
  useReturnFocus();
  const navigate = useNavigate();
  const { orgSlug = "personal", workspaceSlug = "personal" } = useParams();
  const release = useOnboardingStore((state) => state.onboarding?.release);
  const dismiss = useOnboardingStore((state) => state.dismissReleaseNotice);
  const noticeVisible = release?.noticeVisible ?? false;
  const [all, setAll] = useState(remembered.all);
  const [open, setOpen] = useState(remembered.open);

  useEffect(() => {
    if (noticeVisible) void dismiss();
  }, [noticeVisible, dismiss]);

  const installed =
    import.meta.env.VITE_APP_VERSION ??
    release?.to ??
    RELEASES[0]?.version ??
    "";
  const range = release ?? { from: null, to: installed };
  const upgraded = releasesBetween(RELEASES, range);
  const notices = securityNoticesOf(upgraded);
  const settings = RELEASE_SETTINGS.filter((setting) =>
    isInReleaseRange(setting.version, range),
  );
  const shown = all ? RELEASES : upgraded.map(withoutSecurity);

  const keys = [
    ...(notices.length > 0 ? [SECURITY_KEY] : []),
    ...shown.flatMap(({ version, categories }) =>
      categories.map(({ name }) => `${version}/${name}`),
    ),
  ];
  const allOpen = keys.length > 0 && keys.every((key) => open.has(key));

  const remember = (next: ReadonlySet<string>) => {
    remembered.open = next;
    setOpen(next);
  };
  const toggle = (key: string) => {
    const next = new Set(open);
    if (!next.delete(key)) next.add(key);
    remember(next);
  };
  const toggleAll = () => {
    remembered.all = !all;
    setAll(!all);
  };

  const onlyLabel = range.from === null ? "This version" : "This update";

  return (
    <PageColumn
      size="narrow"
      head={
        <Button
          variant="ghost"
          size="sm"
          icon={<ArrowLeft aria-hidden="true" className="h-4 w-4" />}
          style={noDragStyle}
          onClick={() =>
            navigate(`/${orgSlug}/${workspaceSlug}/settings/updates`, {
              state: { focusId: WHATS_NEW_BUTTON_ID },
            })
          }
        >
          Back to Updates
        </Button>
      }
    >
      <PageTitle
        title="What's new in APIWeave"
        subtitle={
          range.from === null
            ? "Changes in this version"
            : "Changes since your previous version"
        }
        actions={
          <span className="font-mono text-body text-text-secondary">
            {range.from === null ? range.to : `${range.from} → ${range.to}`}
          </span>
        }
      />

      <div className="space-y-8">
        {!RELEASES.some(({ version }) => version === installed) && (
          <Notice tone="info">
            Release notes unavailable for {installed}.{" "}
            <a
              href={PROJECT_CHANGELOG}
              target="_blank"
              rel="noreferrer"
              className="underline underline-offset-2"
            >
              Open the project changelog
            </a>
          </Notice>
        )}

        {notices.length > 0 && (
          <ReleaseSecurityCard
            notices={notices}
            showVersions={upgraded.length > 1}
            expanded={open.has(SECURITY_KEY)}
            onToggle={() => toggle(SECURITY_KEY)}
          />
        )}

        {settings.length > 0 && <ReleaseNewSettings settings={settings} />}

        <section aria-labelledby="release-changes-heading">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2
              id="release-changes-heading"
              className="text-heading font-semibold text-text-primary"
            >
              {all ? "All releases" : "All changes"}
            </h2>
            <div className="flex gap-1">
              <Button variant="ghost" size="sm" onClick={toggleAll}>
                {all ? `${onlyLabel} only` : "All releases"}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={keys.length === 0}
                onClick={() => remember(new Set(allOpen ? [] : keys))}
              >
                {allOpen ? "Collapse all" : "Expand all"}
              </Button>
            </div>
          </div>
          <ReleaseChangeList releases={shown} open={open} onToggle={toggle} />
        </section>
      </div>
    </PageColumn>
  );
}
