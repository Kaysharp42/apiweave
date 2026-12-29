import type { WebInterfaceStatus } from "./WebInterfaceStatus"

/**
 * Settings › Web interface, exposed by preload as `__APIWEAVE_WEB__`. Off the
 * router: a local agent must never open the app to a browser.
 */
export type WebInterfaceBridge = {
  readonly getStatus: () => Promise<WebInterfaceStatus>
  /** Off also signs out every browser. */
  readonly setEnabled: (enabled: boolean) => Promise<WebInterfaceStatus>
  readonly setSignInRequired: (required: boolean) => Promise<WebInterfaceStatus>
  /** A browser tab says whether it holds unsaved work, which the app asks about before it quits. */
  readonly noteUnsaved: (unsaved: boolean) => Promise<void>
  /** Opens the default browser on a one-time link that signs it in. */
  readonly openInBrowser: () => Promise<void>
  readonly copySignInLink: () => Promise<void>
}
