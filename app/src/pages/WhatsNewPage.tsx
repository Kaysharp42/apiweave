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
import { appName } from "@shared/utils/appName";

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

/** What is expanded and whether every release shows, restored on the way back from a setting. */
function useReader() {
  // Coming back from a setting, the location names the control to focus.
  const returning =
    typeof (useLocation().state as { focusId?: unknown } | null)?.focusId ===
    "string";
  const [start] = useState(() => recall(returning));
  const [all, setAll] = useState(start.all);
  const [open, setOpen] = useState(start.open);

  const show = (keys: Iterable<string>) => {
    remembered.open = new Set(keys);
    setOpen(remembered.open);
  };
  const toggle = (key: string) => {
    const next = new Set(open);
    if (!next.delete(key)) next.add(key);
    show(next);
  };
  const toggleAll = () => {
    remembered.all = !all;
    setAll(!all);
  };
  return { all, open, show, toggle, toggleAll, scrollTop: start.scrollTop };
}

function BackToUpdates() {
  const navigate = useNavigate();
  const { orgSlug = "personal", workspaceSlug = "personal" } = useParams();
  return (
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
  );
}

function WhatsNewTitle({
  from,
  to,
  allThrough,
}: {
  readonly from: string | null;
  readonly to: string;
  /** The installed version while every release shows; null for the upgrade alone. */
  readonly allThrough: string | null;
}) {
  const upgrade =
    from === null
      ? "Changes in this version"
      : "Changes since your previous version";
  return (
    <PageTitle
      title={`What's new in ${appName()}`}
      subtitle={
        allThrough === null
          ? upgrade
          : `All published releases through ${allThrough}`
      }
      actions={
        // Backed with the page colour: the ASCII field runs behind this corner.
        <span className="inline-flex h-7 items-center rounded-(--aw-radius-sm) bg-surface px-2 font-mono text-body text-text-secondary tabular-nums">
          {from === null ? to : `${from} → ${to}`}
        </span>
      }
    />
  );
}

function NotesUnavailable({ version }: { readonly version: string }) {
  return (
    <Notice tone="info">
      Release notes unavailable for {version}.{" "}
      <a
        href={PROJECT_CHANGELOG}
        target="_blank"
        rel="noreferrer"
        className="underline underline-offset-2"
      >
        Open the project changelog
      </a>
    </Notice>
  );
}

/** The changes themselves, with the switch to every release and Expand all. */
function ReleaseChanges({
  releases,
  keys,
  upgradeOnly,
  reader: { all, open, show, toggle, toggleAll },
}: {
  readonly releases: readonly ReleaseNotes[];
  /** Every disclosure on the page, the security card's included. */
  readonly keys: readonly string[];
  readonly upgradeOnly: string;
  readonly reader: ReturnType<typeof useReader>;
}) {
  const allOpen = keys.length > 0 && keys.every((key) => open.has(key));
  return (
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
            {all ? `${upgradeOnly} only` : "All releases"}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={keys.length === 0}
            onClick={() => show(allOpen ? [] : keys)}
          >
            {allOpen ? "Collapse all" : "Expand all"}
          </Button>
        </div>
      </div>
      <ReleaseChangeList releases={releases} open={open} onToggle={toggle} />
    </section>
  );
}

export function WhatsNewPage() {
  useReturnFocus();
  const release = useOnboardingStore((state) => state.onboarding?.release);
  const dismiss = useOnboardingStore((state) => state.dismissReleaseNotice);
  const noticeVisible = release?.noticeVisible ?? false;
  const reader = useReader();
  const { all, open, toggle } = reader;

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

  return (
    <PageColumn size="narrow" head={<BackToUpdates />}>
      <WhatsNewTitle
        from={range.from}
        to={range.to}
        allThrough={all ? installed : null}
      />

      <ScrollMemory start={reader.scrollTop} />
      <div className="space-y-8">
        {!RELEASES.some(({ version }) => version === installed) && (
          <NotesUnavailable version={installed} />
        )}

        {notices.length > 0 && (
          <ReleaseSecurityCard
            releases={notices}
            expanded={open.has(SECURITY_KEY)}
            onToggle={() => toggle(SECURITY_KEY)}
          />
        )}

        {settings.length > 0 && <ReleaseNewSettings settings={settings} />}

        <ReleaseChanges
          releases={shown}
          keys={keys}
          upgradeOnly={range.from === null ? "This version" : "This update"}
          reader={reader}
        />
      </div>
    </PageColumn>
  );
}
