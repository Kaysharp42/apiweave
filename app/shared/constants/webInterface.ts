/**
 * Where a browser reaches the web interface. `.localhost` names always resolve
 * to this computer and count as a secure context over plain HTTP, so there is
 * no hosts file or certificate to install.
 */
export const WEB_INTERFACE_HOST = "apiweave.localhost"

/** One router call: the browser's counterpart of `INVOKE_CHANNEL`. */
export const WEB_INVOKE_PATH = "/api/invoke"

/** The WebSocket carrying `{ channel, payload }`, the events the window gets over IPC. */
export const WEB_EVENTS_PATH = "/api/events"