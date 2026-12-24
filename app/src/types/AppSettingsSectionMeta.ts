import type { LucideIcon } from "lucide-react";

/** Static presentation metadata for one app-scoped settings page. */
export interface AppSettingsSectionMeta {
  readonly icon: LucideIcon;
  readonly title: string;
  readonly subtitle: string;
  /** Needs a privileged bridge, so the web interface leaves it out. */
  readonly desktopOnly?: true;
}
