import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

/** A labelled control on one settings row. */
export interface SettingRowProps {
  readonly title: string;
  readonly description?: ReactNode;
  /** 16px, secondary ink; rarely used. */
  readonly icon?: LucideIcon;
  /** Right-aligned and shrink-0. */
  readonly control: ReactNode;
  /** Put the control under the text at full width (long selects, inputs). */
  readonly block?: boolean;
  /** Dims the text to 50%, never recolours. */
  readonly disabled?: boolean;
}
