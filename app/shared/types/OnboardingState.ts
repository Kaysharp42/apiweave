import type { ReleaseInterval } from "./ReleaseInterval"

/**
 * What APIWeave still has to offer the person at this computer: first setup, the
 * last upgrade's changes, and the new settings they put off. Belongs to the app
 * profile, never to a workspace.
 */
export interface OnboardingState {
  /** A new profile whose setup list was neither skipped nor outgrown. */
  readonly setupPending: boolean
  /** The latest upgrade; null until this profile has been upgraded once. */
  readonly release: ReleaseInterval | null
  /** Ids from `RELEASE_SETTINGS` saved for later, oldest first. */
  readonly savedSettings: readonly string[]
}
