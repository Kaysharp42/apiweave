import { createElement } from "react";
import { toast } from "sonner";
import {
  WEB_EVENTS_PATH,
  WEB_EVENTS_PROTOCOL,
  WEB_SESSION_PATH,
  WEB_SIGN_INS_END_META,
} from "@shared/constants/webInterface";
import { ANSWER_MS, sessionToken } from "./webSession";
import { appName } from "@shared/utils/appName";
import type { ConnectionHooks } from "../types/ConnectionHooks";
import type { ConnectionFailure } from "../types/ConnectionFailure";

type Listener = (payload: unknown) => void;

/** What main sends: an event, or the answer to one of this tab's calls. */
type Message =
  | { readonly channel: string; readonly payload: unknown }
  | { readonly id: number; readonly ok: true; readonly data?: unknown }
  | { readonly id: number; readonly ok: false; readonly message: string };

interface PendingCall {
  readonly resolve: (data: unknown) => void;
  readonly reject: (error: Error) => void;
}

const RECONNECT_MS = 2_000;
const CONNECTION_TOAST = "web-interface-connection";
const RELOAD_TOAST = "web-interface-reload";

const listeners = new Map<string, Set<Listener>>();
const pending = new Map<number, PendingCall>();
/** Calls made while the socket is still opening, in order. */
const waiting: string[] = [];
let socket: WebSocket | null = null;
let open = false;
let lastCall = 0;
let givenUp = false;
/** The port has refused this page's name: the host was restarted, and this page cannot reach it again. */
let restarted = false;
let scriptsStopped = false;
let trying = false;

/** The host was lost, and it is one the page asks the person about before it sends anything again. */
export const connectionGivenUp = (): boolean => givenUp;
/** The page loads no script any more, also if it has connected again. */
export const loadsNoScripts = (): boolean => scriptsStopped;

/** Why a call cannot be sent. */
export function notConnected(): Error {
  if (restarted) return new Error(`${appName()} was restarted. Open the web interface again from the tray.`);
  // For a host whose sign-ins end with it, starting it is not enough to get this page back.
  if (toldToReturn() !== null) return new Error(`Not connected to ${appName()}.`);
  return new Error(`${appName()} is not running. Start it, then try again.`);
}

/**
 * Who holds the port now is not known, so the page takes no more code from it: the browser refuses
 * every script, worker and stylesheet from here on, and nothing in the page can lift that.
 */
function stopLoadingScripts(): void {
  if (scriptsStopped) return;
  const rule = document.createElement("meta");
  rule.httpEquiv = "Content-Security-Policy";
  rule.content = "script-src 'none'; worker-src 'none'; style-src 'unsafe-inline'";
  document.head.append(rule);
  scriptsStopped = true;
}

export function emit(channel: string, payload: unknown): void {
  for (const listener of [...(listeners.get(channel) ?? [])]) listener(payload);
}

export function subscribe<T>(
  channel: string,
  callback: (value: T) => void,
): () => void {
  const listener = callback as Listener;
  const onChannel = listeners.get(channel) ?? new Set<Listener>();
  listeners.set(channel, onChannel.add(listener));
  return () => {
    onChannel.delete(listener);
    if (onChannel.size === 0) listeners.delete(channel);
  };
}

/** JSON has no `undefined`: a trailing one is left out, so main sees an argument not given. */
function givenArgs(args: readonly unknown[]): readonly unknown[] {
  return args.slice(0, args.findLastIndex((arg) => arg !== undefined) + 1);
}

/** One privileged call, the counterpart of preload's `ipcRenderer.invoke`. Calls reach main in order. */
export function call<T>(channel: string, ...args: readonly unknown[]): Promise<T> {
  const current = socket;
  if (current === null) return Promise.reject(notConnected());
  const id = ++lastCall;
  const message = JSON.stringify({ id, channel, args: givenArgs(args) });
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (data: unknown) => void, reject });
    if (open) current.send(message);
    else waiting.push(message);
  });
}

function receive(message: Message): void {
  if ("channel" in message) {
    emit(message.channel, message.payload);
    return;
  }
  const answered = pending.get(message.id);
  pending.delete(message.id);
  if (message.ok) answered?.resolve(message.data);
  else answered?.reject(new Error(message.message));
}

/** Nothing on its way will be answered now, whether or not main received it. */
function dropCalls(): void {
  waiting.length = 0;
  const dropped = [...pending.values()];
  pending.clear();
  for (const { reject } of dropped) {
    reject(new Error(`The connection to ${appName()} was lost. Try again.`));
  }
}

/**
 * For a host whose sign-ins end with it, what that host says to do to get back.
 * Such a page does not reconnect by itself: after a lost connection it sends
 * nothing until the person asks.
 */
function toldToReturn(): string | null {
  return document.querySelector(`meta[name="${WEB_SIGN_INS_END_META}"]`)?.getAttribute("content") ?? null;
}

/** What the message about a lost connection says, and how to get back. */
function lostText(told: string, failure?: ConnectionFailure): string {
  const back = told || "Open the web interface again from the tray.";
  if (restarted) return back;
  if (failure === "other") return `Something else answers at this address. ${back}`;
  if (failure === "refused") return `${appName()} did not accept this page's sign-in. ${back}`;
  const silent = failure === "silent" ? `${appName()} does not answer. ` : "";
  return `${silent}Changes can't be saved. ${told || `If ${appName()} was restarted, open the page again with Open in browser in its tray menu or under Settings › Web interface.`}`;
}

function askToConnect(hooks: ConnectionHooks, told: string, failure?: ConnectionFailure): void {
  const description = `${lostText(told, failure)} A download leaves out the chosen environment and, as Export does, credentials typed into the workflow.`;
  const title = restarted ? `${appName()} was restarted` : `${failure === undefined ? "Not" : "Still not"} connected to ${appName()}`;
  toast.error(title, {
    id: CONNECTION_TOAST,
    description,
    duration: Infinity,
    dismissible: false,
    className: "aw-toast-two-buttons",
    // A button of our own: sonner ignores its second button on a toast that cannot be dismissed.
    cancel: createElement("button", { type: "button", "data-button": true, "data-cancel": true, onClick: hooks.download }, "Download unsaved changes"),
    action: restarted
      ? undefined
      : {
          label: "Try again",
          onClick: (event) => {
            // The toast stays until a connection opens.
            event.preventDefault();
            void tryAgain(hooks, told);
          },
        },
  });
}

async function tryAgain(hooks: ConnectionHooks, told: string): Promise<void> {
  if (socket !== null || trying) return;
  trying = true;
  // Asked without the sign-in first. A host answers that with 401 or 403, and with 421 once it was
  // restarted under another name. The sign-in follows only the first two.
  const answer = await fetch(WEB_SESSION_PATH, { signal: AbortSignal.timeout(ANSWER_MS) }).catch(() => null);
  trying = false;
  if (answer?.status === 401 || answer?.status === 403) {
    connect(hooks, true);
    return;
  }
  restarted = answer?.status === 421;
  askToConnect(hooks, told, answer === null ? "silent" : "other");
}

/** Opens the socket, and opens it again when it closes: by itself, or for some hosts when the person asks. */
export function connect(hooks: ConnectionHooks, reconnecting = false): void {
  const url = new URL(WEB_EVENTS_PATH, window.location.href);
  url.protocol = "ws:";
  const opening = new WebSocket(url, [WEB_EVENTS_PROTOCOL, sessionToken()]);
  socket = opening;
  opening.onopen = () => {
    open = true;
    givenUp = false;
    restarted = false;
    for (const message of waiting.splice(0)) opening.send(message);
    if (!reconnecting) return;
    toast.dismiss(CONNECTION_TOAST);
    if (scriptsStopped) {
      toast.warning(`Connected to ${appName()} again`, {
        id: RELOAD_TOAST,
        description: "Parts of the page that were not loaded yet open after a reload. Save your changes first.",
        duration: Infinity,
        action: { label: "Reload", onClick: () => window.location.reload() },
      });
    }
    hooks.onReconnected();
  };
  opening.onmessage = (message) => {
    receive(JSON.parse(String(message.data)) as Message);
  };
  opening.onclose = () => {
    const wasOpen = open;
    open = false;
    socket = null;
    dropCalls();
    const told = toldToReturn();
    if (told !== null) {
      givenUp = true;
      stopLoadingScripts();
      toast.dismiss(RELOAD_TOAST);
      askToConnect(hooks, told, reconnecting && !wasOpen ? "refused" : undefined);
      return;
    }
    if (wasOpen || !reconnecting) {
      toast.error(`Not connected to ${appName()}`, {
        id: CONNECTION_TOAST,
        description: "Changes can't be saved until it is running again. If it is running, reload this page.",
        duration: Infinity,
      });
    }
    setTimeout(() => connect(hooks, true), RECONNECT_MS);
  };
}
