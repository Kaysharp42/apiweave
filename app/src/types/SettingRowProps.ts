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
  /**
   * The row takes a not-allowed cursor; the title and description keep full
   * contrast (owner, 2026-12-01). The row does not reach into `control`: pass
   * `disabled` to the control too, which is the only thing that reads as
   * disabled.
   */
  readonly disabled?: boolean;
}
