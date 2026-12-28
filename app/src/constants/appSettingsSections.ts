import {
  AppWindow,
  Bot,
  Globe,
  HardDrive,
  Info,
  ListChecks,
  MonitorSmartphone,
  MousePointer2,
  Network,
  Palette,
  Plug,
  RefreshCw,
  UserRound,
} from "lucide-react";
import { offers } from "../utils/offers";
import type { AppSettingsSectionMeta } from "../types/AppSettingsSectionMeta";
import { appName } from "@shared/utils/appName";

/**
 * The app-scoped settings, keyed by the last URL segment.
 *
 * Metadata only — the panel components live behind lazy imports in
 * `AppSettingsPage`. The sidebar renders this list on every session, and
 * importing the panels from here put the agents, MCP, network and update
 * bundles back into the canvas entry no matter how the route was split.
 *
 * Every page shares one centred 880px column; a section never sets its own.
 */
const ALL_SECTIONS: Readonly<Record<string, AppSettingsSectionMeta>> = {
  "getting-started": {
    icon: ListChecks,
    title: "Getting started",
    subtitle: "Optional setup, in any order",
  },
  agents: {
    icon: Bot,
    needs: "agents",
    title: "Agents",
    subtitle: "Launch a coding agent in your project folder",
  },
  appearance: {
    icon: Palette,
    title: "Appearance",
    subtitle: "Theme for the whole app",
  },
  background: {
    icon: AppWindow,
    needs: "background",
    title: "Background",
    subtitle: "Tray and start at login",
  },
  browser: {
    icon: Globe,
    title: "Browser",
    subtitle: "Which browser runs browser steps, and whether it shows",
  },
  canvas: {
    icon: MousePointer2,
    title: "Canvas",
    subtitle: "Auto-save, drag, zoom and snap behaviour",
  },
  "git-accounts": {
    icon: UserRound,
    needs: "accounts",
    title: "Git accounts",
    subtitle: "GitHub and GitLab accounts your workspaces sync as",
  },
  "mcp-server": {
    icon: Plug,
    needs: "agents",
    title: "MCP server",
    subtitle: "Let agents drive your workflows",
  },
  network: {
    icon: Network,
    title: "Network",
    subtitle: offers("local-paths") ? "Proxy, trusted certificates and client certificates" : "Proxy and trusted certificates",
  },
  storage: {
    icon: HardDrive,
    title: "Storage",
    subtitle: "How long history is kept, and the space it takes",
  },
  updates: {
    icon: RefreshCw,
    needs: "updates",
    title: "Updates",
    subtitle: "Check for and install new versions",
  },
  "web-interface": {
    icon: MonitorSmartphone,
    needs: "web-interface",
    title: "Web interface",
    subtitle: `Use ${appName()} in your browser`,
  },
  about: {
    icon: Info,
    title: "About",
    subtitle: "Version, platform and where your data lives",
  },
};

/** The pages this interface has: a host may lack what some of them are for. */
export const APP_SETTINGS_SECTIONS: Readonly<
  Record<string, AppSettingsSectionMeta>
> = Object.fromEntries(
  Object.entries(ALL_SECTIONS).filter(
    ([, section]) => section.needs === undefined || offers(section.needs),
  ),
);

/** A settings page left out because the host lacks what it is for. */
export function isHiddenSettingsSection(slug: string): boolean {
  return ALL_SECTIONS[slug] !== undefined && APP_SETTINGS_SECTIONS[slug] === undefined;
}
