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

/** Leaves for the page that says how to sign in, and never resolves, unless this browser is signed in. */
export async function requireWebSession(): Promise<void> {
  const answer = await fetch(WEB_SESSION_PATH, {
    headers: sessionHeaders(),
  }).catch(() => undefined);
  if (answer?.status !== 401) return;
  window.location.replace(WEB_SIGNED_OUT_PATH);
  await new Promise<never>(() => undefined);
}
