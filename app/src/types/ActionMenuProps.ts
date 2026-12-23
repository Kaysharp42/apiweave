import type { LucideIcon } from "lucide-react";
import type { ActionMenuItem } from "./ActionMenuItem";

/** A button that opens a list of actions, not a value. */
export interface ActionMenuProps {
  /** Accessible name of the trigger and the list, e.g. "More actions for run abc123". */
  readonly label: string;
  /** Visible trigger text. Without it the trigger is a 30px ghost icon button. */
  readonly text?: string;
  /** Trigger icon; MoreHorizontal by default. */
  readonly icon?: LucideIcon;
  readonly items: readonly ActionMenuItem[];
  /** Only with `text`; secondary by default. */
  readonly variant?: "secondary" | "ghost";
}
