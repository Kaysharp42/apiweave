import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onAgentWrite, onRunStarted } from "./apiweaveClient";
import { installWebBridge } from "./webBridge";

vi.mock("sonner", () => ({ toast: { error: vi.fn(), dismiss: vi.fn() } }));

const sockets: FakeSocket[] = [];

class FakeSocket {
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((message: { data: string }) => void) | null = null;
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
});
