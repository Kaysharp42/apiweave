import type { HTMLAttributes } from "react";

export interface SpinnerProps extends HTMLAttributes<HTMLOutputElement> {
  size?: "xs" | "sm" | "md" | "lg";
}
