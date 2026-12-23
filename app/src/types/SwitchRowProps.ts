import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

/** A settings row whose control is a switch, and whose whole row is the hit target. */
export interface SwitchRowProps {
  readonly title: string;
  readonly description?: ReactNode;
  readonly checked: boolean;
  /** Receives the next value. */
  readonly onChange: (next: boolean) => void;
  /**
   * The switch shows disabled and the row takes a not-allowed cursor, with no
   * hover and no row-click; the title and description keep full contrast.
   */
  readonly disabled?: boolean;
  readonly icon?: LucideIcon;
  /**
   * ToggleSetting's old look for dialog forms: no row padding, hover or
   * row-click. Settings cards inside a `Card flush` drop it.
   */
  readonly bare?: boolean;
}
