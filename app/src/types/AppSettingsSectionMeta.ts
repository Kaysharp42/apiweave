import type { HostFeature } from "@shared/constants/webInterface";
import type { LucideIcon } from "lucide-react";

/** Static presentation metadata for one app-scoped settings page. */
export interface AppSettingsSectionMeta {
  readonly icon: LucideIcon;
  readonly title: string;
  readonly subtitle: string;
  /** The page is there only when the host has this. */
  readonly needs?: HostFeature;
}
