import { createElement } from "react";
import { toast } from "sonner";
import {
  WEB_EVENTS_PATH,
  WEB_EVENTS_PROTOCOL,
  WEB_SIGN_INS_END_META,
} from "@shared/constants/webInterface";
import { proveHost, sessionToken } from "./webSession";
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
/** Once the sign-in was refused: it is rarely the host that changes its mind. */
const REFUSED_RECONNECT_MS = 10_000;
const CONNECTION_TOAST = "web-interface-connection";
const RELOAD_TOAST = "web-interface-reload";

const listeners = new Map<string, Set<Listener>>();
const pending = new Map<number, PendingCall>();
/** Calls made while the socket is still opening, in order. */
const waiting: string[] = [];
let socket: WebSocket | null = null;
let open = false;
let lastCall = 0;
let lost = false;
/** The port has refused this page's name: the host was restarted, and this page cannot reach it again. */
let restarted = false;
/** The host answered that it does not hold this page's sign-in. */
let refused = false;
let scriptsStopped = false;
let trying = false;
let nextAsk: ReturnType<typeof setTimeout> | undefined;

/** The host was lost, and has not shown since that it is the one: the sign-in goes to nobody. */
export const connectionLost = (): boolean => lost;
/** The page loads no script any more, also if it has connected again. */
export const loadsNoScripts = (): boolean => scriptsStopped;

/** Why a call cannot be sent. */
export function notConnected(): Error {
  if (restarted) return new Error(`${appName()} was restarted. Open the web interface again from the tray.`);
  // For a host whose sign-ins end with it, starting it is not enough to get this page back.
  if (refused || toldToReturn() !== null) return new Error(`Not connected to ${appName()}.`);
  return new Error(`${appName()} is not running. Start it, then try again.`);
}

/**
 * Who holds the port now is not known, so the page loads nothing more from it: the browser refuses
 * every script, worker, stylesheet, picture, font, medium, frame and manifest of it from here on, and
 * nothing in the page can lift that. Not only for what they could run: a browser keeps the connection
 * opened for any of them, and would use it again for what comes later, a new sign-in link too.
 */
function stopLoadingScripts(): void {
  if (scriptsStopped) return;
  const rule = document.createElement("meta");
  rule.httpEquiv = "Content-Security-Policy";
  rule.content = [
    "script-src 'none'",
    "worker-src 'none'",
    "style-src 'unsafe-inline'",
    // Without `'self'`: pictures from elsewhere and those the page makes still show.
    "img-src https: data: blob:",
    "font-src data:",
    "media-src data: blob:",
    "frame-src 'none'",
    "manifest-src 'none'",
  ].join("; ");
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

/** For a host whose sign-ins last, while the page asks for it again by itself. */
function showAsking(): void {
  toast.error(`Not connected to ${appName()}`, {
    id: CONNECTION_TOAST,
    description: "Changes can't be saved until it is running again. This page then connects by itself.",
    duration: Infinity,
    // The message of an ended sign-in may stand under this id, and what is not said here stays.
    dismissible: true,
    className: "",
    action: null,
    cancel: null,
  });
}

/**
 * What the message with **Try again** says, and how to get back. `told` is null for a host whose
 * sign-ins last, which gets this message only when the sign-in has ended.
 */
function lostText(told: string | null, failure?: ConnectionFailure): string {
  // A new link comes from the running app only. The page's own address may be answered by anything.
  if (told === null) return `${appName()} no longer accepts this page's sign-in, so changes can't be saved. Click Try again. If this message stays, open a new sign-in link from ${appName()} in another tab: this page then connects by itself.`;
  const back = told || "Open the web interface again from the tray.";
  if (restarted) return back;
  if (failure === "other") return `Something else answers at this address. ${back}`;
  if (failure === "unchecked") return `This browser cannot check what answers at this address. ${back}`;
  if (failure === "refused") return `${appName()} did not accept this page's sign-in. ${back}`;
  const silent = failure === "silent" ? `${appName()} does not answer. ` : "";
  return `${silent}Changes can't be saved. ${told || `If ${appName()} was restarted, open the page again with Open in browser in its tray menu or under Settings › Web interface.`}`;
}

function askToConnect(hooks: ConnectionHooks, told: string | null, failure?: ConnectionFailure): void {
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
          label: trying ? "Trying…" : "Try again",
          onClick: (event) => {
            // The toast stays until a connection opens.
            event.preventDefault();
            void tryAgain(hooks, told, failure);
          },
        },
  });
}

/** The host has shown that it is the one: the socket is opened again. */
function comeBack(hooks: ConnectionHooks): void {
  // The message of an ended sign-in says nothing true now, also if the socket then does not open.
  if (refused) showAsking();
  refused = false;
  connect(hooks, true);
}

async function tryAgain(hooks: ConnectionHooks, told: string | null, shown?: ConnectionFailure): Promise<void> {
  if (socket !== null || trying) return;
  trying = true;
  // An answer can take seconds: the button says that one is on its way.
  askToConnect(hooks, told, shown);
  // It fails where the browser has no Web Crypto.
  const answer = await proveHost().catch(() => "unchecked" as const);
  trying = false;
  // The page asked by itself meanwhile, and was quicker.
  if (socket !== null) return;
  // A host whose sign-ins last is not restarted under another name: whoever says so is not it.
  restarted = told !== null && answer === "restarted";
  if (answer === "proven") comeBack(hooks);
  else askToConnect(hooks, told, answer === "restarted" ? undefined : answer);
}

/**
 * For a host whose sign-ins last: opens the socket again once the host has shown that it is the one,
 * and until then asks again. A refusal does not end that, since anything on the port can answer it.
 */
function reconnectSoon(hooks: ConnectionHooks): void {
  // One ask is waiting at a time.
  clearTimeout(nextAsk);
  nextAsk = setTimeout(() => {
    proveHost().then(
      (answer) => {
        // Try again was quicker.
        if (socket !== null) return;
        if (answer === "proven") return comeBack(hooks);
        // Said once: what stands on the screen is not written again with every ask.
        if (answer === "refused" && !refused) {
          refused = true;
          askToConnect(hooks, null, answer);
        }
        reconnectSoon(hooks);
      },
      () => reconnectSoon(hooks),
    );
  }, refused ? REFUSED_RECONNECT_MS : RECONNECT_MS);
}

/**
 * Opens the socket, and opens it again when it closes: by itself, or for some hosts when the person asks.
 * Either way only after {@link proveHost}. The first time needs none: the page has just come from the host.
 */
export function connect(hooks: ConnectionHooks, reconnecting = false): void {
  clearTimeout(nextAsk);
  const url = new URL(WEB_EVENTS_PATH, window.location.href);
  url.protocol = "ws:";
  const opening = new WebSocket(url, [WEB_EVENTS_PROTOCOL, sessionToken()]);
  socket = opening;
  opening.onopen = () => {
    open = true;
    lost = false;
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
    lost = true;
    dropCalls();
    // Who holds the port from here on is not known: see `stopLoadingScripts`.
    stopLoadingScripts();
    toast.dismiss(RELOAD_TOAST);
    const told = toldToReturn();
    if (told !== null) {
      askToConnect(hooks, told, reconnecting && !wasOpen ? "refused" : undefined);
      return;
    }
    if (wasOpen || !reconnecting) showAsking();
    reconnectSoon(hooks);
  };
}
