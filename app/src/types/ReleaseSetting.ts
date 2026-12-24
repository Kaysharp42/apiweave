/** A setting a release added or changed, offered as "Configure now" or "Later". */
export interface ReleaseSetting {
  /** Stable: saved reminders refer to it. Never reuse or rename one. */
  readonly id: string;
  /** The release that introduced the decision. */
  readonly version: string;
  readonly title: string;
  /** One line: the decision to make. */
  readonly description: string;
  /** One line: what already changed by default, and what "Later" cannot undo. */
  readonly change: string;
  /** A key of `APP_SETTINGS_SECTIONS`. */
  readonly section: string;
}
