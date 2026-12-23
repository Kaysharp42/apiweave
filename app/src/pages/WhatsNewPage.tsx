import { useContext, useEffect, useLayoutEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { useLocation, useNavigate, useParams } from "react-router";
import changelog from "../../../CHANGELOG.md?raw";
import { Button } from "../components/atoms/Button";
import { PageColumn } from "../components/layout/PageColumn";
import { PageTitle } from "../components/layout/PageTitle";
import { Notice } from "../components/molecules/Notice";
import { ReleaseChangeList } from "../components/organisms/ReleaseChangeList";
import { ReleaseNewSettings } from "../components/organisms/ReleaseNewSettings";
import { ReleaseSecurityCard } from "../components/organisms/ReleaseSecurityCard";
import { RELEASE_SETTINGS } from "../constants/releaseSettings";
import { PageScrollerContext } from "../contexts/PageScrollerContext";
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

// Where the reader was, for the way back from a setting; it is not persisted.
const remembered: {
  all: boolean;
  open: ReadonlySet<string>;
  scrollTop: number;
} = { all: false, open: new Set(), scrollTop: 0 };

/** A fresh visit starts from the top with the upgrade's changes collapsed. */
function recall(returning: boolean): typeof remembered {
  if (!returning) {
    Object.assign(remembered, { all: false, open: new Set(), scrollTop: 0 });
  }
  return { ...remembered };
}

/** Keeps the page's scroll position in `remembered`, from inside its scroller. */
function ScrollMemory({ start }: { readonly start: number }) {
  const scroller = useContext(PageScrollerContext);
  useLayoutEffect(() => {
    if (scroller === null) return;
    scroller.scrollTop = start;
    const keep = () => {
      remembered.scrollTop = scroller.scrollTop;
    };
    scroller.addEventListener("scroll", keep);
    return () => scroller.removeEventListener("scroll", keep);
  }, [scroller, start]);
  return null;
}

/** The upgrade's security notices are in their own card, so their rows go. */
function withoutSecurity(release: ReleaseNotes): ReleaseNotes {
  return {
    ...release,
    categories: release.categories.filter(({ name }) => name !== SECURITY),
  };
}

function securityNoticesOf(releases: readonly ReleaseNotes[]) {
  return releases.flatMap(({ version, categories }) => {
    const items = categories
      .filter(({ name }) => name === SECURITY)
      .flatMap((category) => category.items);
    return items.length > 0 ? [{ version, items }] : [];
  });
}

export function WhatsNewPage() {
  useReturnFocus();
  const navigate = useNavigate();
  const { orgSlug = "personal", workspaceSlug = "personal" } = useParams();
  const release = useOnboardingStore((state) => state.onboarding?.release);
  const dismiss = useOnboardingStore((state) => state.dismissReleaseNotice);
  const noticeVisible = release?.noticeVisible ?? false;
  // Coming back from a setting, the location names the control to focus.
  const returning =
    typeof (useLocation().state as { focusId?: unknown } | null)?.focusId ===
    "string";
  const [start] = useState(() => recall(returning));
  const [all, setAll] = useState(start.all);
  const [open, setOpen] = useState(start.open);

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
  // The upgrade's security notices are in the card above, in either view.
  const shown = (all ? RELEASES : upgraded).map((item) =>
    upgraded.includes(item) ? withoutSecurity(item) : item,
  );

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
          (all && `All published releases through ${installed}`) ||
          (range.from === null
            ? "Changes in this version"
            : "Changes since your previous version")
        }
        actions={
          // Backed with the page colour: the ASCII field runs behind this corner.
          <span className="inline-flex h-7 items-center rounded-(--aw-radius-sm) bg-surface px-2 font-mono text-body text-text-secondary tabular-nums">
            {range.from === null ? range.to : `${range.from} → ${range.to}`}
          </span>
        }
      />

      <ScrollMemory start={start.scrollTop} />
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
            releases={notices}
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
