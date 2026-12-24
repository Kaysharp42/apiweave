/**
 * What stopping tracking would delete for good besides git's own history: the
 * records the open branch does not have, which only another branch can bring
 * back, with their runs, versions and saved secrets.
 */
export interface GitUntrackLoss {
  /** The open branch, whose content the workspace keeps. */
  readonly branch: string
  readonly workflows: number
  readonly projects: number
  readonly environments: number
  readonly presets: number
  /** Sent back to `untrack` to confirm exactly these records. */
  readonly confirm: string
}
