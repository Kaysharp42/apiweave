import { toast } from "sonner";
import {
  WEB_EVENTS_PATH,
  WEB_EVENTS_PROTOCOL,
  WEB_SIGN_INS_END_META,
} from "@shared/constants/webInterface";
import { sessionToken } from "./webSession";
import { offers } from "./offers";
import { appName } from "@shared/utils/appName";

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
export const NOT_RUNNING = `${appName()} is not running. Start it, then try again.`;

const listeners = new Map<string, Set<Listener>>();
const pending = new Map<number, PendingCall>();
/** Calls made while the socket is still opening, in order. */
const waiting: string[] = [];
let socket: WebSocket | null = null;
let open = false;
let lastCall = 0;
let givenUp = false;

/** The host was lost, and it is one the page asks the person about before it sends anything again. */
export const connectionGivenUp = (): boolean => givenUp;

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
  if (current === null) return Promise.reject(new Error(NOT_RUNNING));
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

function askToConnect(onReconnected: () => void, told: string, retried: boolean): void {
  toast.error(`${retried ? "Still not" : "Not"} connected to ${appName()}`, {
    id: CONNECTION_TOAST,
    description: `Changes can't be saved. ${told || "Open this page from Settings › Web interface in the desktop app."}`,
    duration: Infinity,
    dismissible: false,
    action: {
      label: "Try again",
      onClick: (event) => {
        // The toast stays until a connection opens.
        event.preventDefault();
        if (socket === null) connect(onReconnected, true);
      },
    },
  });
}

/** Opens the socket, and opens it again when it closes: by itself, or for some hosts when the person asks. */
export function connect(onReconnected: () => void, reconnecting = false): void {
  const url = new URL(WEB_EVENTS_PATH, window.location.href);
  url.protocol = "ws:";
  const opening = new WebSocket(url, [WEB_EVENTS_PROTOCOL, sessionToken()]);
  socket = opening;
  opening.onopen = () => {
    open = true;
    givenUp = false;
    for (const message of waiting.splice(0)) opening.send(message);
    if (!reconnecting) return;
    toast.dismiss(CONNECTION_TOAST);
    onReconnected();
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
      askToConnect(onReconnected, told, reconnecting && !wasOpen);
      return;
    }
    if (wasOpen || !reconnecting) {
      toast.error(`Not connected to ${appName()}`, {
        id: CONNECTION_TOAST,
        description: offers("web-interface")
          ? "Changes can't be saved until it is running again. If it is running, open this page from Settings › Web interface in the desktop app."
          : "Changes can't be saved until it is running again. If it is running, reload this page.",
        duration: Infinity,
      });
    }
    setTimeout(() => connect(onReconnected, true), RECONNECT_MS);
  };
}
