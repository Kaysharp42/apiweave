/** The local web interface, as Settings › Web interface shows it. */
export type WebInterfaceStatus = {
  /** The user's saved choice. On without a `url` means it could not start. */
  readonly enabled: boolean
  readonly signInRequired: boolean
  /** The address a browser opens, or null while nothing is listening. */
  readonly url: string | null
}
