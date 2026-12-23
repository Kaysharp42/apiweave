import type { LucideIcon } from "lucide-react";

/** One action in an `ActionMenu`. */
export interface ActionMenuItem {
  readonly label: string;
  readonly icon?: LucideIcon;
  readonly onSelect: () => void;
  readonly disabled?: boolean;
  /** Destructive row: icon and label in status-error. */
  readonly intent?: "error";
  readonly separatorBefore?: boolean;
}
