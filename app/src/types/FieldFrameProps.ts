import type { ReactNode } from "react";

export interface FieldFrameProps {
  id: string;
  label?: string | undefined;
  error?: string | undefined;
  helperText?: string | undefined;
  /** The control itself, rendered between the label and the messages. */
  children: ReactNode;
}
