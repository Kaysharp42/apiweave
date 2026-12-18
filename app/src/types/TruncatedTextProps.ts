export interface TruncatedTextProps {
  /** The text; when it does not fit, hovering or focusing it shows all of it. */
  children: string;
  /** Shown instead of the text when it is clipped, for a name that carries more than it prints. */
  content?: string;
  className?: string;
}
