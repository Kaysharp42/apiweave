/** A setting a release added or changed, offered as "Configure now" or "Later". */
export interface ReleaseSetting {
  /** Stable: saved reminders refer to it. Never reuse or rename one. */
  readonly id: string;
  /** The release that introduced the decision. */
  readonly version: string;
  readonly title: string;
  /** One line: what it does, and what changed if the person does nothing. */
  readonly description: string;
  /** A key of `APP_SETTINGS_SECTIONS`. */
  readonly section: string;
}
