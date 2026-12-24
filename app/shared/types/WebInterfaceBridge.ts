import type { WebInterfaceStatus } from "./WebInterfaceStatus"

/**
 * Settings › Web interface, exposed by preload as `__APIWEAVE_WEB__`. Off the
 * router: neither a local agent nor a signed-in browser may open the app to
 * another browser.
 */
export type WebInterfaceBridge = {
  readonly getStatus: () => Promise<WebInterfaceStatus>
  /** Off also signs out every browser. */
  readonly setEnabled: (enabled: boolean) => Promise<WebInterfaceStatus>
  /** Opens the default browser on a one-time link that signs it in. */
  readonly openInBrowser: () => Promise<void>
}