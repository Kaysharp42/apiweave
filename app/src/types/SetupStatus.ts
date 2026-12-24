import type { LucideIcon } from "lucide-react";
import type { GitSyncIntent } from "./GitSyncIntent";

/** What a setup row can confirm about where it stands: an icon and words, coloured by intent. */
export interface SetupStatus {
  readonly icon: LucideIcon;
  readonly text: string;
  readonly intent: GitSyncIntent;
}
