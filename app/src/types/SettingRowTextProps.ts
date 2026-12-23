import type { ReactNode } from "react";

export interface SettingRowTextProps {
  title: string;
  description?: ReactNode | undefined;
  icon?: React.ElementType | undefined;
  /** Classes on the description paragraph; the two row kinds space it differently. */
  descriptionClassName: string;
  descriptionId?: string | undefined;
}
