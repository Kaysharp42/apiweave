import {
  WEB_SESSION_PATH,
  WEB_SESSION_STORAGE_KEY,
  WEB_SIGNED_OUT_PATH,
} from "@shared/constants/webInterface";

/** This browser's sign-in, put there by the link the desktop app opens. */
export function sessionToken(): string {
  return window.localStorage.getItem(WEB_SESSION_STORAGE_KEY) ?? "none";
}

export function sessionHeaders(): Record<string, string> {
  return { Authorization: `Bearer ${sessionToken()}` };
}

/**
 * Leaves for the page that says how to sign in, and never resolves, unless this
 * browser is signed in. Then: what the host remembers for the page, or null
 * where the browser keeps that.
 */
export async function requireWebSession(): Promise<Record<
  string,
  string
> | null> {
  const answer = await fetch(WEB_SESSION_PATH, {
    headers: sessionHeaders(),
  }).catch(() => undefined);
  if (answer?.status === 401) {
    window.location.replace(WEB_SIGNED_OUT_PATH);
    await new Promise<never>(() => undefined);
  }
  if (answer?.status !== 200) return null;
  return (await answer.json().catch(() => ({}))) as Record<string, string>;
}
