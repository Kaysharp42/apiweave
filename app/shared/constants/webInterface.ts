/*
 * A browser reaches the web interface under a `.localhost` name. Those always
 * resolve to this computer and count as a secure context over plain HTTP, so
 * there is no hosts file or certificate to install.
 */

/** One router call: the browser's counterpart of `INVOKE_CHANNEL`. */
export const WEB_INVOKE_PATH = "/api/invoke"

/** The WebSocket carrying `{ channel, payload }`, the events the window gets over IPC. */
export const WEB_EVENTS_PATH = "/api/events"

/** Answers 204 to a signed-in browser and 401 to any other. */
export const WEB_SESSION_PATH = "/api/session"

/** The page for a browser that is not signed in. */
export const WEB_SIGNED_OUT_PATH = "/signed-out"

/**
 * Where a browser keeps its sign-in: `localStorage`, which belongs to one port.
 * A cookie would go to every program that listens on another port of this
 * name, and on a shared computer that can be another user's.
 */
export const WEB_SESSION_STORAGE_KEY = "apiweave.session"

/** The event socket's subprotocol. The sign-in follows it in the list: a page cannot set a socket's headers. */
export const WEB_EVENTS_PROTOCOL = "apiweave"

/** The page's `<meta>` that lists what its host offers. A page without it, as in the desktop app, has everything. */
export const WEB_OFFERS_META = "apiweave-offers"

/** The page's `<meta>` with the theme a host remembers, for the first paint. `index.html` repeats the name. */
export const WEB_THEME_META = "apiweave-theme"

/** The page's `<meta>` with the product's name, from a host. A page without it says APIWeave. */
export const WEB_NAME_META = "apiweave-name"

/**
 * The page's `<meta>` from a host whose sign-ins end with it, with what that host says to do to get
 * back. A page with it sends nothing after it loses its host, until the person asks.
 */
export const WEB_SIGN_INS_END_META = "apiweave-sign-ins-end"

/**
 * What a host may do without. The page shows nothing of what its host does not offer.
 * `auto-commit-start` is only how history starts: without it, **Commit automatically** is still there to turn on.
 */
export type HostFeature = "agents" | "updates" | "accounts" | "background" | "web-interface" | "browser-install" | "file-choice" | "local-paths" | "folder-window" | "run-files" | "auto-commit-start"
