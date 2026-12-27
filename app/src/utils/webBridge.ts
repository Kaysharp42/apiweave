import { toast } from "sonner";
import {
  WEB_EVENTS_PATH,
  WEB_EVENTS_PROTOCOL,
  WEB_INVOKE_PATH,
} from "@shared/constants/webInterface";
import type { ContractResult } from "@shared/contract/errors";
import {
  parseWithBytes,
  stringifyWithBytes,
} from "@shared/utils/bytesJson";
import {
  AGENT_WRITE_CHANNEL,
  PROJECT_RUN_CHANGED_CHANNEL,
  RUN_FINISHED_CHANNEL,
  RUN_INPUTS_MISSING_CHANNEL,
  RUN_STARTED_CHANNEL,
  runProgressChannel,
  WORKFLOW_CHANGED_CHANNEL,
} from "../../core/ipc/channels";
import { sessionHeaders, sessionToken } from "./webSession";

type Listener = (payload: unknown) => void;

const RECONNECT_MS = 2_000;
const CONNECTION_TOAST = "web-interface-connection";
/** The lists every page refetches after an agent's write, and so after a gap in events. */
const REFETCHED_DOMAINS = [
  "workspaces",
  "workflows",
  "environments",
  "nodePresets",
] as const;

const listeners = new Map<string, Set<Listener>>();

function emit(channel: string, payload: unknown): void {
  for (const listener of [...(listeners.get(channel) ?? [])]) listener(payload);
}

function subscribe<T>(channel: string, callback: (value: T) => void): () => void {
  const listener = callback as Listener;
  const onChannel = listeners.get(channel) ?? new Set<Listener>();
  listeners.set(channel, onChannel.add(listener));
  return () => {
    onChannel.delete(listener);
    if (onChannel.size === 0) listeners.delete(channel);
  };
}

async function invoke(
  domain: string,
  action: string,
  payload: unknown,
): Promise<ContractResult<unknown>> {
  const response = await fetch(WEB_INVOKE_PATH, {
    method: "POST",
    headers: { ...sessionHeaders(), "Content-Type": "application/json" },
    body: stringifyWithBytes({ domain, action, payload }),
  }).catch(() => {
    throw new Error("APIWeave is not running. Start it, then try again.");
  });
  if (response.status === 401) {
    throw new Error(
      "This browser is signed out. In the desktop app, open Settings › Web interface and click Open in browser.",
    );
  }
  const body = parseWithBytes(await response.text());
  // The desktop bridge rejects on an internal error; so does this one.
  if (!response.ok) throw new Error((body as { message: string }).message);
  return body as ContractResult<unknown>;
}

/** Receives main's events, and reconnects for as long as the page is open. */
function connect(reconnecting: boolean): void {
  const url = new URL(WEB_EVENTS_PATH, window.location.href);
  url.protocol = "ws:";
  const socket = new WebSocket(url, [WEB_EVENTS_PROTOCOL, sessionToken()]);
  let opened = false;
  socket.onopen = () => {
    opened = true;
    if (!reconnecting) return;
    toast.dismiss(CONNECTION_TOAST);
    for (const domain of REFETCHED_DOMAINS) {
      emit(AGENT_WRITE_CHANNEL, { domain, action: "reconnect" });
    }
  };
  socket.onmessage = (message) => {
    const { channel, payload } = JSON.parse(String(message.data)) as {
      readonly channel: string;
      readonly payload: unknown;
    };
    emit(channel, payload);
  };
  socket.onclose = () => {
    if (opened || !reconnecting) {
      toast.error("Not connected to APIWeave", {
        id: CONNECTION_TOAST,
        description:
          "Changes can't be saved until it is running again. If it is running, open this page from Settings › Web interface.",
        duration: Infinity,
      });
    }
    setTimeout(() => connect(true), RECONNECT_MS);
  };
}

/**
 * Gives the page in a browser the bridge preload gives the desktop window.
 * Only the router's half: every privileged bridge stays absent, which is how
 * the UI already knows a feature needs the desktop app.
 */
export function installWebBridge(): void {
  const bridge: NonNullable<Window["__APIWEAVE_IPC__"]> = {
    invoke,
    onRunProgress: (runId, callback) =>
      subscribe(runProgressChannel(runId), callback),
    onRunStarted: (callback) => subscribe(RUN_STARTED_CHANNEL, callback),
    onRunFinished: (callback) => subscribe(RUN_FINISHED_CHANNEL, callback),
    onRunInputsMissing: (callback) =>
      subscribe(RUN_INPUTS_MISSING_CHANNEL, callback),
    onProjectRunChanged: (callback) =>
      subscribe(PROJECT_RUN_CHANGED_CHANNEL, callback),
    onAgentWrite: (callback) => subscribe(AGENT_WRITE_CHANNEL, callback),
    onWorkflowChanged: (callback) =>
      subscribe(WORKFLOW_CHANGED_CHANNEL, callback),
  };
  window.__APIWEAVE_IPC__ = bridge;
  connect(false);
}
