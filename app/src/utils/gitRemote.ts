/** A remote over HTTPS, the only kind a `gh`/`glab` account is bound to (Phase 3's rule). */
export const HTTPS_REMOTE = /^https:\/\//i;

/** The host an `https://` URL is on, with its port unless it is HTTPS's own: what an account's `host` is compared with. Null for any other URL. */
export function httpsHost(url: string): string | null {
  return HTTPS_REMOTE.test(url) && URL.canParse(url) ? new URL(url).host : null;
}

/** A message from whatever a call threw: an error's own, or the value's text. */
export const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));
