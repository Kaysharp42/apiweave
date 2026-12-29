import { WEB_INVOKE_PATH } from "@shared/constants/webInterface";
import type { ContractResult } from "@shared/contract/errors";
import type { BrowserRecordingEvent } from "@shared/types/BrowserRecordingEvent";
import type { EditsSettleRequest } from "@shared/types/EditsSettleRequest";
import { offers } from "./offers";
import {
  parseWithBytes,
  stringifyWithBytes,
} from "@shared/utils/bytesJson";
import { createBridges } from "../../core/ipc/bridges";
import {
  AGENT_WRITE_CHANNEL,
  BROWSER_RECORDING_CHANNEL,
  GIT_EDITS_SETTLE_ENDED_CHANNEL,
  GIT_EDITS_SETTLE_REQUEST_CHANNEL,
  GIT_STATUS_CHANGED_CHANNEL,
  UPDATE_STATUS_CHANGED_CHANNEL,
} from "../../core/ipc/channels";
import { attachWebOutput, reattachWebOutput } from "./webAgentOutput";
import { call, connect, connectionLost, emit, notConnected, subscribe } from "./webConnection";
import useTabStore from "../stores/TabStore";
import { appName } from "@shared/utils/appName";
import { downloadUnsavedWork } from "./downloadUnsavedWork";
import { sessionHeaders } from "./webSession";

/** The lists every page refetches after an agent's write, and so after a gap in events. */
const REFETCHED_DOMAINS = [
  "workspaces",
  "workflows",
  "environments",
  "nodePresets",
  "agentSessions",
] as const;

/** Workspaces main asked this tab to stop saving into, until it says the switch is over. */
const settling = new Set<string>();
/** The recording this tab is showing, until its `ended`. */
let recording: BrowserRecordingEvent | null = null;

async function invoke(
  domain: string,
  action: string,
  payload: unknown,
): Promise<ContractResult<unknown>> {
  if (connectionLost()) throw notConnected();
  const response = await fetch(WEB_INVOKE_PATH, {
    method: "POST",
    // Not for cookies, there are none. A browser keeps requests without its credentials on
    // connections of their own, so the token never goes over one that a proof was asked on
    // (`proveHost`). The `Authorization` header is the page's own, and is sent all the same.
    credentials: "omit",
    headers: { ...sessionHeaders(), "Content-Type": "application/json" },
    body: stringifyWithBytes({ domain, action, payload }),
  }).catch(() => {
    throw notConnected();
  });
  if (response.status === 401) {
    throw new Error(
      offers("web-interface")
        ? "This browser is signed out. In the desktop app, go to Settings › Web interface, click Copy sign-in link, paste it into a new tab’s address bar, then try again here."
        : `This browser is signed out. Open a new sign-in link from ${appName()} in another tab, then try again here.`,
    );
  }
  const body = parseWithBytes(await response.text());
  // The desktop bridge rejects on an internal error; so does this one.
  if (!response.ok) throw new Error((body as { message: string }).message);
  return body as ContractResult<unknown>;
}

const bridges = createBridges({ call, subscribe });

/** A recording that ended while this tab was not connected: its `ended` never arrived. */
async function endMissedRecording(): Promise<void> {
  if (recording === null) return;
  const { recordingId, workflowId } = recording;
  const resume = await bridges.browser.recordingStatus();
  const same = resume?.status.recordingId === recordingId ? resume : null;
  if (same?.active === true) return;
  emit(BROWSER_RECORDING_CHANNEL, {
    kind: "ended",
    recordingId,
    workflowId,
    lastSeq: same?.lastSeq ?? 0,
  } satisfies BrowserRecordingEvent);
}

/** Whether a tab of this page holds work that is not saved, as the desktop app was last told. */
let toldUnsaved = false;

/** The app cannot ask a browser before it quits, so it is told beforehand, and asks its own user. */
function tellUnsaved(again = false): void {
  if (!offers("web-interface")) return;
  const unsaved = useTabStore.getState().tabs.some((tab) => tab.isDirty || tab.draft !== undefined);
  // A new connection knows nothing of this tab, which is what `false` says.
  if (unsaved === (again ? false : toldUnsaved)) return;
  toldUnsaved = unsaved;
  bridges.web.noteUnsaved(unsaved).catch(() => undefined);
}

/** Catches up on the events main sent while this tab was not connected. */
function resync(): void {
  tellUnsaved(true);
  for (const domain of REFETCHED_DOMAINS) {
    emit(AGENT_WRITE_CHANNEL, { domain, action: "reconnect" });
  }
  // Main gave up on this tab's answer when it went, so nothing else ends these.
  for (const workspaceId of settling) {
    emit(GIT_EDITS_SETTLE_ENDED_CHANNEL, workspaceId);
  }
  reattachWebOutput();
  const lostAgain = (): void => undefined;
  bridges.git.statusAll().then(
    (statuses) => {
      for (const status of statuses) emit(GIT_STATUS_CHANGED_CHANNEL, status);
    },
    lostAgain,
  );
  if (offers("updates")) {
    bridges.updates.getStatus().then(
      (status) => emit(UPDATE_STATUS_CHANGED_CHANNEL, status),
      lostAgain,
    );
  }
  endMissedRecording().catch(lostAgain);
}

/** Remembers what a lost connection would leave half done, for `resync`. */
function followUnfinished(): void {
  subscribe<BrowserRecordingEvent>(BROWSER_RECORDING_CHANNEL, (event) => {
    recording = event.kind === "ended" ? null : event;
  });
  subscribe<EditsSettleRequest>(
    GIT_EDITS_SETTLE_REQUEST_CHANNEL,
    ({ workspaceId }) => {
      settling.add(workspaceId);
    },
  );
  subscribe<string>(GIT_EDITS_SETTLE_ENDED_CHANNEL, (workspaceId) => {
    settling.delete(workspaceId);
  });
}

/**
 * Gives the page in a browser the bridges preload gives the desktop window, so
 * the interface is the same in both. Router calls are HTTP requests; the
 * privileged ones share the event socket (`webConnection.ts`).
 */
export function installWebBridge(): void {
  window.__APIWEAVE_IPC__ = { invoke, ...bridges.events };
  window.__APIWEAVE_DESKTOP__ = {
    ...(offers("background") ? bridges.background : {}),
    // The browser asks before closing a tab itself; see `main.tsx`.
    onCloseRequested: () => () => undefined,
  };
  if (offers("agents")) {
    window.__APIWEAVE_MCP__ = bridges.mcp;
    window.__APIWEAVE_AGENTS__ = {
      ...bridges.agents,
      attachOutput: attachWebOutput,
    };
  }
  if (offers("updates")) window.__APIWEAVE_UPDATES__ = bridges.updates;
  window.__APIWEAVE_OAUTH__ = bridges.oauth;
  window.__APIWEAVE_NETWORK__ = bridges.network;
  window.__APIWEAVE_STORAGE__ = bridges.storage;
  if (offers("web-interface")) window.__APIWEAVE_WEB__ = bridges.web;
  window.__APIWEAVE_BROWSER__ = bridges.browser;
  window.__APIWEAVE_GIT__ = bridges.git;
  followUnfinished();
  connect({ onReconnected: resync, download: downloadUnsavedWork });
  useTabStore.subscribe(() => tellUnsaved());
}
