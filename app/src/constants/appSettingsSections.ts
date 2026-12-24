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
import type { AppSettingsSectionMeta } from "../types/AppSettingsSectionMeta";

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
export const APP_SETTINGS_SECTIONS: Readonly<
  Record<string, AppSettingsSectionMeta>
> = {
  "getting-started": {
    icon: ListChecks,
    title: "Getting started",
    subtitle: "Optional setup, in any order",
  },
  agents: {
    icon: Bot,
    title: "Agents",
    subtitle: "Launch a coding agent in your project folder",
    desktopOnly: true,
  },
  appearance: {
    icon: Palette,
    title: "Appearance",
    subtitle: "Theme for the whole app",
  },
  background: {
    icon: AppWindow,
    title: "Background",
    subtitle: "Tray and start at login",
    desktopOnly: true,
  },
  browser: {
    icon: Globe,
    title: "Browser",
    subtitle: "Which browser runs browser steps, and whether it shows",
    desktopOnly: true,
  },
  canvas: {
    icon: MousePointer2,
    title: "Canvas",
    subtitle: "Auto-save, drag, zoom and snap behaviour",
  },
  "git-accounts": {
    icon: UserRound,
    title: "Git accounts",
    subtitle: "GitHub and GitLab accounts your workspaces sync as",
    desktopOnly: true,
  },
  "mcp-server": {
    icon: Plug,
    title: "MCP server",
    subtitle: "Let agents drive your workflows",
    desktopOnly: true,
  },
  network: {
    icon: Network,
    title: "Network",
    subtitle: "Proxy, trusted certificates and client certificates",
    desktopOnly: true,
  },
  storage: {
    icon: HardDrive,
    title: "Storage",
    subtitle: "How long history is kept, and the space it takes",
    desktopOnly: true,
  },
  updates: {
    icon: RefreshCw,
    title: "Updates",
    subtitle: "Check for and install new versions",
    desktopOnly: true,
  },
  "web-interface": {
    icon: MonitorSmartphone,
    title: "Web interface",
    subtitle: "Use APIWeave in your browser",
    desktopOnly: true,
  },
  about: {
    icon: Info,
    title: "About",
    subtitle: "Version, platform and where your data lives",
  },
};
