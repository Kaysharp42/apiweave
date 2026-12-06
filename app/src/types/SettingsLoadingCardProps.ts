/** What a settings panel shows until its settings have been read. */
export interface SettingsLoadingCardProps {
  /** The panel's first card title, kept while it loads. */
  readonly title: string;
  /** What is being read, e.g. "Reading network settings…". */
  readonly label: string;
  /** Set when the read failed: shown instead of the spinner. */
  readonly error: string | null;
}
