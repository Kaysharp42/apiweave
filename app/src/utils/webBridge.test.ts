import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { WEB_SIGN_INS_END_META } from "@shared/constants/webInterface";
import { agents, git, onAgentWrite, onRunStarted } from "./apiweaveClient";
import { installWebBridge } from "./webBridge";

vi.mock("sonner", () => ({ toast: { error: vi.fn(), dismiss: vi.fn() } }));

const sockets: FakeSocket[] = [];

class FakeSocket {
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((message: { data: string }) => void) | null = null;
  readonly send = vi.fn<(message: string) => void>();
  constructor() {
    sockets.push(this);
  }
}

describe("installWebBridge", () => {
  const original = window.__APIWEAVE_IPC__;

  beforeEach(() => {
    vi.useFakeTimers();
    sockets.length = 0;
    vi.stubGlobal("WebSocket", FakeSocket);
    installWebBridge();
  });

  afterEach(() => {
    sockets.at(-1)?.onclose?.();
    vi.useRealTimers();
    if (original) window.__APIWEAVE_IPC__ = original;
  });

  it("delivers main's events until the listener unsubscribes", () => {
    const callback = vi.fn();
    const unsubscribe = onRunStarted(callback);
    const send = () =>
      sockets[0]?.onmessage?.({
        data: JSON.stringify({ channel: "apiweave:run-started", payload: { runId: "r1" } }),
      });

    send();
    unsubscribe();
    send();

    expect(callback).toHaveBeenCalledExactlyOnceWith({ runId: "r1" });
  });

  it("reconnects after a drop and has the lists refetch what they missed", () => {
    const refetch = vi.fn();
    onAgentWrite(refetch);
    sockets[0]?.onopen?.();
    expect(refetch).not.toHaveBeenCalled();

    sockets[0]?.onclose?.();
    vi.advanceTimersByTime(2_000);
    sockets[1]?.onopen?.();

    expect(refetch).toHaveBeenCalledWith({ domain: "workflows", action: "reconnect" });
  });

  it("sends nothing after it lost a host whose sign-ins end with it, until the person asks", async () => {
    const meta = document.createElement("meta");
    meta.name = WEB_SIGN_INS_END_META;
    meta.content = "Run the program again.";
    document.head.append(meta);
    const fetched = vi.fn();
    vi.stubGlobal("fetch", fetched);
    const refetch = vi.fn();
    onAgentWrite(refetch);
    try {
      sockets[0]?.onopen?.();
      sockets[0]?.onclose?.();
      vi.advanceTimersByTime(60_000);
      expect(sockets).toHaveLength(1);
      await expect(window.__APIWEAVE_IPC__?.invoke("workflows", "list", undefined)).rejects.toThrow("not running");
      expect(fetched).not.toHaveBeenCalled();

      const shown = vi.mocked(toast.error).mock.lastCall?.[1];
      expect(shown?.description).toContain("Run the program again.");
      (shown?.action as { onClick(event: { preventDefault(): void }): void }).onClick({ preventDefault: () => undefined });
      expect(sockets).toHaveLength(2);
      sockets[1]?.onopen?.();
      expect(refetch).toHaveBeenCalledWith({ domain: "workflows", action: "reconnect" });
    } finally {
      meta.remove();
      vi.unstubAllGlobals();
    }
  });

  it("sends privileged calls in order once connected, and settles each by its answer", async () => {
    const socket = sockets[0];
    const state = git.mergeState("ws", undefined);
    const listed = git.statusAll();
    expect(socket?.send).not.toHaveBeenCalled();
    socket?.onopen?.();
    const sent = socket?.send.mock.calls.map(([message]) => JSON.parse(message)) ?? [];
    // The argument not given stays not given, rather than arriving as null.
    expect(sent.map(({ channel, args }) => [channel, args])).toEqual([
      ["git:mergeState", ["ws"]],
      ["git:statusAll", []],
    ]);

    socket?.onmessage?.({ data: JSON.stringify({ id: sent[1].id, ok: false, message: "No git." }) });
    await expect(listed).rejects.toThrow("No git.");
    socket?.onclose?.();
    await expect(state).rejects.toThrow("connection");
  });

  it("shows a terminal's own stream, and starts it over after a reconnect", async () => {
    const socket = sockets[0];
    socket?.onopen?.();
    const onEvent = vi.fn();
    const attached = agents.attachOutput("s1", onEvent);
    const request = JSON.parse(socket?.send.mock.lastCall?.[0] ?? "{}");
    const chunk = (streamId: string, data: string) => ({
      data: JSON.stringify({ channel: "apiweave:agent-output", payload: { streamId, event: { kind: "output", sessionId: "s1", data } } }),
    });
    // The replay can overtake the answer to the attach.
    socket?.onmessage?.(chunk(request.args[1], "replay"));
    socket?.onmessage?.({ data: JSON.stringify({ id: request.id, ok: true, data: true }) });
    await attached;
    socket?.onmessage?.(chunk("another", "not mine"));

    socket?.onclose?.();
    vi.advanceTimersByTime(2_000);
    sockets[1]?.onopen?.();

    expect(onEvent.mock.calls.map(([event]) => event.data)).toEqual(["replay", "\u001bc"]);
    const again = sockets[1]?.send.mock.calls.map(([message]) => JSON.parse(message)) ?? [];
    expect(again.find(({ channel }) => channel === "agents:attachStream")?.args[0]).toBe("s1");
  });
});
