/**
 * One open copy of the interface: the desktop window, or one tab of a
 * signed-in browser. Compared by identity, so the same object must stand for
 * the same window or connection for as long as it lives.
 */
export interface InterfaceClient {
  readonly kind: "window" | "tab"
  /** False once the window or tab is gone: nothing sent to it arrives. */
  readonly isOpen: () => boolean
  readonly send: (channel: string, payload: unknown) => void
}
