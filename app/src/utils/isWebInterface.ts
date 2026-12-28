/**
 * Whether this page is the web interface in the user's browser, not the desktop
 * window: served over plain HTTP under a `.localhost` name, which only a host
 * of the interface answers. It decides what the page shows, never what is allowed.
 */
export function isWebInterface(): boolean {
  return (
    typeof window !== "undefined" &&
    window.location.protocol === "http:" &&
    window.location.hostname.endsWith(".localhost")
  );
}
