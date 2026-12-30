import type { LucideIcon } from "lucide-react";

export interface SidebarLoadFailedProps {
  readonly icon: LucideIcon;
  /** What could not be loaded, in the plural. */
  readonly items: "Workflows" | "Projects";
  readonly onRetry: () => void;
}
