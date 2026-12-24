/** One install request from main to the utility-process install host. */
export interface BrowserInstallRequest {
  readonly type: "install"
  readonly browsersDir: string
  /** Proxy settings and mirrors for the host only; never contains the proxy login. */
  readonly env: Readonly<Record<string, string>>
  /** Trusted CA certificates for the download connection, default roots included. */
  readonly ca?: readonly string[]
}

/** What the install host reports back: whole-percent progress and one final outcome. */
export type BrowserInstallReply =
  | { readonly type: "progress"; readonly percent: number }
  | { readonly type: "installed" }
  | { readonly type: "failed"; readonly code?: string; readonly status?: number }
