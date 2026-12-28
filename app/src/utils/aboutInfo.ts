import type { AppInfo } from "@shared/types/AppInfo";
import { appName, OWN_NAME } from "@shared/utils/appName";
import { ABOUT_LICENCE, ABOUT_LICENCE_URL, builtOn } from "../constants/AboutLinks";

const PLATFORM_NAMES: Readonly<Record<string, string>> = {
  win32: "Windows",
  darwin: "macOS",
  linux: "Linux",
};

/** "Windows (x64) · 10.0.22631" — the kernel release, not a marketing name. */
export function platformLabel(info: AppInfo): string {
  const name = PLATFORM_NAMES[info.platform] ?? info.platform;
  return `${name} (${info.arch}) · ${info.osVersion}`;
}

/** A host without the desktop app: it has no Electron, and its version is not the interface's. */
export const isHostInfo = (info: AppInfo): boolean => info.electron === "unknown";

/** The version of the interface itself, which the sidebar shows too. */
export const interfaceVersion = (info: AppInfo): string =>
  isHostInfo(info) ? (import.meta.env.VITE_APP_VERSION ?? info.version) : info.version;

/** Whether a host gave the product a name of its own. Its version is then the one to show first. */
export const isBranded = (): boolean => appName() !== OWN_NAME;

/**
 * The plain-text block Copy diagnostics puts on the clipboard: versions,
 * platform and the data folder, and nothing that could carry a credential.
 */
export function diagnosticsText(info: AppInfo): string {
  return [
    ...(isBranded()
      ? [`${appName()} ${info.version}`, `${builtOn(interfaceVersion(info))}, ${ABOUT_LICENCE} licence: ${ABOUT_LICENCE_URL}`]
      : [
          `${appName()} ${interfaceVersion(info)}`,
          ...(isHostInfo(info) ? [`Host ${info.version}`] : [`Electron ${info.electron}`, `Chromium ${info.chromium}`]),
        ]),
    `Node ${info.node}`,
    `Platform ${platformLabel(info)}`,
    `Data folder ${info.dataFolder}`,
  ].join("\n");
}
