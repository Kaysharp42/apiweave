/**
 * The releases an upgrade covered: every one after `from`, up to and including
 * `to`. `from` is null when the previous version is unknown, and then only `to`
 * itself is meant.
 */
export interface ReleaseInterval {
  readonly from: string | null
  readonly to: string
  /** Home still shows its "installed" notice: neither opened nor dismissed yet. */
  readonly noticeVisible: boolean
}
