/**
 * Where a page opened from setup or What's new goes back to. Travels in the
 * router's location state as `{ returnTo: SettingsReturn }`.
 */
export interface SettingsReturn {
  /** "Back to setup", "Back to What's new". */
  readonly label: string;
  readonly path: string;
  /** DOM id of the control that opened the page; it takes focus again on return. */
  readonly focusId: string;
}
