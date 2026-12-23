import type { InputHTMLAttributes } from "react";

export interface InputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "size"> {
  label?: string;
  error?: string;
  helperText?: string;
  size?: "xs" | "sm" | "md" | "lg";
  /** `field` is the well; `bare` shows the well only on hover or focus. */
  variant?: "field" | "bare";
  id?: string;
}
