import {
  WEB_SESSION_PATH,
  WEB_SESSION_STORAGE_KEY,
  WEB_SIGNED_OUT_PATH,
} from "@shared/constants/webInterface";
import { appName } from "@shared/utils/appName";

let temporaryToken: string | undefined;

export function sessionToken(): string {
  return temporaryToken ?? window.localStorage.getItem(WEB_SESSION_STORAGE_KEY) ?? "none";
}

export function sessionHeaders(): Record<string, string> {
  return { Authorization: `Bearer ${sessionToken()}` };
}

const TRIES = 3;
const PAUSE_MS = 1000;
/** How long one answer may take; without a limit the page could stay blank. */
export const ANSWER_MS = 10_000;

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
