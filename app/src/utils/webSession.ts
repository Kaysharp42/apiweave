import {
  WEB_SESSION_PATH,
  WEB_SESSION_STORAGE_KEY,
  WEB_SIGNED_OUT_PATH,
} from "@shared/constants/webInterface";

let temporaryToken: string | undefined;

export function sessionToken(): string {
  return temporaryToken ?? window.localStorage.getItem(WEB_SESSION_STORAGE_KEY) ?? "none";
}

export function sessionHeaders(): Record<string, string> {
  return { Authorization: `Bearer ${sessionToken()}` };
}

/** Leaves for the page that says how to sign in, and never resolves, unless this browser is signed in. */
export async function requireWebSession(): Promise<void> {
  const answer = await fetch(WEB_SESSION_PATH, {
    method: "POST",
    headers: sessionHeaders(),
  }).catch(() => undefined);
  if (answer?.status === 200) {
    temporaryToken = ((await answer.json()) as { token: string }).token;
    return;
  }
  if (answer?.status !== 401) return;
  window.location.replace(WEB_SIGNED_OUT_PATH);
  await new Promise<never>(() => undefined);
}
