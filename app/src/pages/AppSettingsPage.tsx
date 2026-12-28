import { Suspense, type ComponentType } from "react";
import { Navigate, useParams } from "react-router";
import { APP_SETTINGS_SECTIONS } from "../constants/appSettingsSections";
import { Spinner } from "../components/atoms/Spinner";
import { SettingsReturnLink } from "../components/molecules/SettingsReturnLink";
import { PageColumn } from "../components/layout/PageColumn";
import { PageTitle } from "../components/layout/PageTitle";
import type { AppSettingsSectionMeta } from "../types";
import { lazyNamed } from "../utils/lazyNamed";

/**
 * The app-scoped settings, keyed by the last URL segment. These used to be
 * modals opened from the sidebar, which put a dialog over the page the user was
 * already on — see `SettingsContent`, which now just navigates here.
 *
 * The metadata is in `constants/appSettingsSections`; each panel is its own
 * chunk, fetched when its page opens. Importing the seven panels here would put
 * all of them in the route chunk, which is the thing the route split is for.
 */
const APP_SETTING_PANELS: Readonly<Record<string, ComponentType>> = {
  about: lazyNamed(
    () => import("../components/organisms/AboutSettingsPanel"),
    "AboutSettingsPanel",
  ),
  agents: lazyNamed(
    () => import("../components/organisms/AgentsSettingsPanel"),
    "AgentsSettingsPanel",
  ),
  appearance: lazyNamed(
    () => import("../components/organisms/AppearanceSettingsPanel"),
    "AppearanceSettingsPanel",
  ),
  background: lazyNamed(
    () => import("../components/organisms/BackgroundSettingsPanel"),
    "BackgroundSettingsPanel",
  ),
  browser: lazyNamed(
    () => import("../components/organisms/BrowserSettingsPanel"),
    "BrowserSettingsPanel",
  ),
  canvas: lazyNamed(
    () => import("../components/organisms/CanvasSettingsPanel"),
    "CanvasSettingsPanel",
  ),
  "getting-started": lazyNamed(
    () => import("../components/organisms/SetupChecklist"),
    "SetupChecklist",
  ),
  "git-accounts": lazyNamed(
    () => import("../components/organisms/GitAccountsSettingsPanel"),
    "GitAccountsSettingsPanel",
  ),
  "mcp-server": lazyNamed(
    () => import("../components/organisms/McpSetupPanel"),
    "McpSetupPanel",
  ),
  network: lazyNamed(
    () => import("../components/organisms/NetworkSettingsPanel"),
    "NetworkSettingsPanel",
  ),
  storage: lazyNamed(
    () => import("../components/organisms/StorageSettingsPanel"),
    "StorageSettingsPanel",
  ),
  updates: lazyNamed(
    () => import("../components/organisms/UpdateSettingsPanel"),
    "UpdateSettingsPanel",
  ),
  "web-interface": lazyNamed(
    () => import("../components/organisms/WebInterfaceSettingsPanel"),
    "WebInterfaceSettingsPanel",
  ),
};

export function AppSettingsPage() {
  const { orgSlug, workspaceSlug, section } = useParams<{
    orgSlug: string;
    workspaceSlug: string;
    section: string;
  }>();
  const entry: AppSettingsSectionMeta | undefined =
    section === undefined || !Object.hasOwn(APP_SETTINGS_SECTIONS, section) ? undefined : APP_SETTINGS_SECTIONS[section];
  const Panel = section === undefined ? undefined : APP_SETTING_PANELS[section];

  // An unknown /settings/* segment lands on the first settings page rather than
  // a 404 inside the shell — the sidebar it arrived from is still standing.
  if (!entry || Panel === undefined) {
    return (
      <Navigate
        to={`/${orgSlug}/${workspaceSlug}/settings/environments`}
        replace
      />
    );
  }

  const { icon: Icon, title, subtitle } = entry;

  return (
    <PageColumn size="narrow" head={<SettingsReturnLink />}>
      <PageTitle
        icon={
          <Icon
            className="h-5 w-5 text-text-secondary"
            aria-hidden="true"
          />
        }
        title={title}
        subtitle={subtitle}
      />

      <Suspense
        fallback={
          <div className="flex h-[120px] items-center justify-center">
            <Spinner size="sm" />
          </div>
        }
      >
        <Panel />
      </Suspense>
    </PageColumn>
  );
}
