import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export interface ProvenanceSectionProps {
  icon: LucideIcon;
  heading: string;
  /** Shown in place of the list when there is nothing to list. */
  emptyText: string;
  isEmpty: boolean;
  /** The `<li>` rows. */
  children: ReactNode;
}
