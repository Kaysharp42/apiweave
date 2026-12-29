/** What the page does for a lost connection, given by the bridge that knows the page. */
export interface ConnectionHooks {
  /** Catches up on what was missed. */
  readonly onReconnected: () => void;
  /** Takes the unsaved work out of the page, without the host. */
  readonly download: () => void;
}
