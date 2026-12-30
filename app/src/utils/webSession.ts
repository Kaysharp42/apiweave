import {
  WEB_PROOF_PATH,
  WEB_SESSION_PATH,
  WEB_SESSION_STORAGE_KEY,
  WEB_SIGNED_OUT_PATH,
} from "@shared/constants/webInterface";
import { appName } from "@shared/utils/appName";
import type { HostAnswer } from "../types/HostAnswer";

let temporaryToken: string | undefined;

const heldToken = (): string | null => temporaryToken ?? window.localStorage.getItem(WEB_SESSION_STORAGE_KEY);

export function sessionToken(): string {
  return heldToken() ?? "none";
}

export function sessionHeaders(): Record<string, string> {
  return { Authorization: `Bearer ${sessionToken()}` };
}

const TRIES = 3;
const PAUSE_MS = 1000;
/** How long one answer may take; without a limit the page could stay blank. */
export const ANSWER_MS = 10_000;

const toHex = (bytes: ArrayBuffer | Uint8Array): string =>
  Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
const fromHex = (text: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(text.match(/../g) ?? [], (byte) => Number.parseInt(byte, 16));
const utf8 = (text: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(text);
const sha256 = async (text: string): Promise<string> => toHex(await crypto.subtle.digest("SHA-256", utf8(text)));

/**
 * Whether whoever answers at this page's address holds this tab's sign-in. Asked
 * before a page that lost its host sends it again: another program may have the
 * port by now. What is sent names the sign-in and lets nobody use it, and the
 * answer is good for this one number only.
 */
export async function proveHost(): Promise<HostAnswer> {
  const token = heldToken();
  // An answer can only show that a sign-in is held, so without one there is nothing to ask.
  if (!token) return "refused";
  const hash = await sha256(token);
  const nonce = toHex(crypto.getRandomValues(new Uint8Array(32)));
  const answer = await fetch(`${WEB_PROOF_PATH}?session=${await sha256(hash)}&nonce=${nonce}`, {
    // Not for cookies, there are none. A browser keeps requests without its credentials on
    // connections of their own, so nothing else, a new sign-in link too, goes over one of these.
    credentials: "omit",
    signal: AbortSignal.timeout(ANSWER_MS),
  }).catch(() => null);
  if (answer === null) return "silent";
  // A host restarted under another name refuses this one.
  if (answer.status === 421) return "restarted";
  // Not 403, which says who may connect and nothing of the sign-in.
  if (answer.status === 401) return "refused";
  if (answer.status !== 200) return "other";
  const proof = await answer.json().then((body: { proof?: unknown }) => body.proof).catch(() => undefined);
  if (typeof proof !== "string") return "other";
  const key = await crypto.subtle.importKey("raw", utf8(hash), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  return (await crypto.subtle.verify("HMAC", key, fromHex(proof), utf8(nonce))) ? "proven" : "other";
}

/** One answer of the session's path. Anything but these three is a failure to read it. */
async function ask(method: "GET" | "POST"): Promise<Response> {
  const answer = await fetch(WEB_SESSION_PATH, {
    method,
    headers: sessionHeaders(),
    signal: AbortSignal.timeout(ANSWER_MS),
  });
  if (![200, 204, 401].includes(answer.status)) {
    throw new Error(`The session was answered with ${answer.status}`);
  }
  return answer;
}

/** What the host remembers, null where the browser keeps that, or "signed-out". */
async function enter(): Promise<Record<string, string> | null | "signed-out"> {
  const entry = await ask("POST");
  if (entry.status === 401) return "signed-out";
  if (entry.status === 200) {
    temporaryToken = ((await entry.json()) as { token: string }).token;
  }
  const told = await ask("GET");
  if (told.status === 401) return "signed-out";
  if (told.status === 204) return null;
  return (await told.json()) as Record<string, string>;
}

/**
 * Says that the page cannot go on, and never resolves: one that went on with
 * nothing remembered would write its defaults over what is stored.
 */
function stopHere(): Promise<never> {
  const box = document.createElement("div");
  box.setAttribute("role", "alert");
  box.className =
    "flex h-screen flex-col items-center justify-center gap-3 text-body text-text-primary";
  const text = document.createElement("p");
  text.textContent = `The page could not start a session with ${appName()}.`;
  const again = document.createElement("button");
  again.type = "button";
  again.textContent = "Try again";
  again.className = "rounded-md border border-border px-3 py-1.5";
  again.addEventListener("click", () => window.location.reload());
  box.append(text, again);
  (document.getElementById("root") ?? document.body).replaceChildren(box);
  return new Promise<never>(() => undefined);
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
  for (let attempt = 1; attempt <= TRIES; attempt += 1) {
    if (attempt > 1) await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    const told = await enter().catch(() => undefined);
    if (told === "signed-out") {
      window.location.replace(WEB_SIGNED_OUT_PATH);
      return new Promise<never>(() => undefined);
    }
    if (told !== undefined) return told;
  }
  return stopHere();
}
