import { createHash, createHmac } from "node:crypto";
import { cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import {
  WEB_INVOKE_PATH,
  WEB_PROOF_PATH,
  WEB_SESSION_STORAGE_KEY,
  WEB_SIGN_INS_END_META,
} from "@shared/constants/webInterface";
import { agents, git, onAgentWrite, onReconnect, onRunStarted } from "./apiweaveClient";
import { installWebBridge } from "./webBridge";
import { ErrorBoundary } from "../components/molecules/ErrorBoundary";
import useTabStore from "../stores/TabStore";
import { signedInHost } from "./__tests__/signed_in_host";

vi.mock("sonner", () => ({ toast: { error: vi.fn(), warning: vi.fn(), dismiss: vi.fn() } }));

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

  let host: ReturnType<typeof signedInHost>;

  /** The page asks the host to show itself, which takes a moment longer than the timer. */
  async function reconnect(): Promise<void> {
    await vi.advanceTimersByTimeAsync(2_000);
    await vi.waitFor(() => expect(sockets).toHaveLength(2));
  }

  const listWorkflows = () => window.__APIWEAVE_IPC__!.invoke("workflows", "list", undefined);
  const lastMessage = () => vi.mocked(toast.error).mock.lastCall?.[1];
  const tryAgain = () =>
    (lastMessage()?.action as { onClick(event: { preventDefault(): void }): void }).onClick({ preventDefault: () => undefined });

  /** A host like `signedInHost`, which also answers the router's calls. */
  function answeringCalls() {
    const fetched = vi.fn(async (path: string, _init?: RequestInit) =>
      path === WEB_INVOKE_PATH ? Response.json({ ok: true }) : host.proof(path),
    );
    vi.stubGlobal("fetch", fetched);
    return fetched;
  }

  /** The page has been refused once, and this browser holds a new sign-in by now. */
  async function refusedThenSignedIn() {
    const fetched = vi.fn(host.proof);
    sockets[0]?.onopen?.();
    host.signOut();
    vi.stubGlobal("fetch", fetched);
    sockets[0]?.onclose?.();
    await vi.advanceTimersByTimeAsync(2_000);
    await vi.waitFor(() => expect(lastMessage()?.description).toContain("no longer accepts"));
    localStorage.setItem(WEB_SESSION_STORAGE_KEY, host.signIn());
    return fetched;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    sockets.length = 0;
    vi.stubGlobal("WebSocket", FakeSocket);
    host = signedInHost();
    localStorage.setItem(WEB_SESSION_STORAGE_KEY, host.token);
    vi.stubGlobal("fetch", vi.fn(host.proof));
    installWebBridge();
  });

  afterEach(() => {
    sockets.at(-1)?.onclose?.();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    localStorage.clear();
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

  it("reconnects after a drop and has the lists refetch what they missed", async () => {
    const refetch = vi.fn();
    const back = vi.fn();
    onAgentWrite(refetch);
    onReconnect(back);
    sockets[0]?.onopen?.();
    expect(refetch).not.toHaveBeenCalled();

    sockets[0]?.onclose?.();
    // Who holds the port now is not known, so nothing comes from it, for any host. Pictures from elsewhere do.
    expect(document.head.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute("content")?.split("; ")).toEqual([
      "script-src 'none'",
      "worker-src 'none'",
      "style-src 'unsafe-inline'",
      "img-src https: data: blob:",
      "font-src data:",
      "media-src data: blob:",
      "frame-src 'none'",
      "manifest-src 'none'",
    ]);
    await reconnect();
    sockets[1]?.onopen?.();

    expect(refetch).toHaveBeenCalledWith({ domain: "workflows", action: "reconnect" });
    // Once, though one event comes for each list.
    expect(back).toHaveBeenCalledOnce();
  });

  it("sends router calls again once the socket is open again", async () => {
    const fetched = answeringCalls();
    sockets[0]?.onopen?.();
    sockets[0]?.onclose?.();
    await expect(listWorkflows()).rejects.toThrow("APIWeave is not running");
    await reconnect();
    sockets[1]?.onopen?.();

    await listWorkflows();
    expect(fetched).toHaveBeenLastCalledWith(WEB_INVOKE_PATH, expect.anything());
  });

  it("offers a reload in a part that did not load only once it is connected again", async () => {
    const Part = (): never => {
      throw new Error("Failed to fetch dynamically imported module");
    };
    const shown = () => render(createElement(ErrorBoundary, { name: "part", children: createElement(Part) }));
    const reload = () => screen.queryByRole("button", { name: "Reload" });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    sockets[0]?.onopen?.();
    sockets[0]?.onclose?.();
    shown();
    expect(reload()).toBeNull();
    cleanup();

    await reconnect();
    sockets[1]?.onopen?.();
    shown();
    expect(reload()).not.toBeNull();
    cleanup();
  });

  it("still sends no router call when the socket it reopens never opens", async () => {
    const fetched = answeringCalls();
    sockets[0]?.onopen?.();
    sockets[0]?.onclose?.();
    await reconnect();
    sockets[1]?.onclose?.();

    await expect(listWorkflows()).rejects.toThrow("APIWeave is not running");
    expect(fetched.mock.calls.map(([path]) => path)).not.toContain(WEB_INVOKE_PATH);
  });

  it("asks again after an ask that failed", async () => {
    sockets[0]?.onopen?.();
    vi.spyOn(crypto.subtle, "digest").mockRejectedValueOnce(new Error("no digest"));
    sockets[0]?.onclose?.();

    await vi.advanceTimersByTimeAsync(2_000);
    await reconnect();
  });

  it("asks on, more slowly and behind one message, after a refusal, and connects by itself after a new sign-in", async () => {
    sockets[0]?.onopen?.();
    host.signOut();
    const fetched = vi.fn(host.proof);
    vi.stubGlobal("fetch", fetched);
    sockets[0]?.onclose?.();

    await vi.advanceTimersByTimeAsync(2_000);
    await vi.waitFor(() => expect(lastMessage()?.description).toContain("no longer accepts this page's sign-in"));
    // A reload would lose what is not saved.
    expect(lastMessage()?.description).not.toMatch(/reload/i);
    expect(lastMessage()?.cancel).toBeDefined();
    await expect(listWorkflows()).rejects.toThrow("Not connected to APIWeave.");

    // An ask starts with a hash, at once; its request follows only when the hash is made.
    const asks = vi.spyOn(crypto.subtle, "digest");
    // An earlier test's spy on it is this one, with what it counted.
    asks.mockClear();
    const messages = vi.mocked(toast.error).mock.calls.length;
    await vi.advanceTimersByTimeAsync(9_000);
    expect(asks).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    await vi.waitFor(() => expect(fetched).toHaveBeenCalledTimes(2));
    expect(toast.error).toHaveBeenCalledTimes(messages);

    // Try again that nothing answers leaves the message and the pace as they are.
    fetched.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    tryAgain();
    await vi.waitFor(() => expect(lastMessage()?.action).toMatchObject({ label: "Try again" }));
    expect(lastMessage()?.description).toContain("no longer accepts");
    const after = vi.mocked(toast.error).mock.calls.length;
    asks.mockClear();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(asks).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5_000);
    await vi.waitFor(() => expect(fetched).toHaveBeenCalledTimes(4));
    expect(toast.error).toHaveBeenCalledTimes(after);

    // As another tab of this browser stores a new sign-in.
    localStorage.setItem(WEB_SESSION_STORAGE_KEY, host.signIn());
    await vi.advanceTimersByTimeAsync(10_000);
    await vi.waitFor(() => expect(sockets).toHaveLength(2));
    sockets[1]?.onopen?.();
    // Nothing is left asking.
    asks.mockClear();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(asks).not.toHaveBeenCalled();
  });

  it("asks nothing more once Try again has connected", async () => {
    await refusedThenSignedIn();
    tryAgain();
    await vi.waitFor(() => expect(sockets).toHaveLength(2));
    sockets[1]?.onopen?.();

    const asks = vi.spyOn(crypto.subtle, "digest");
    // An earlier test's spy on it is this one, with what it counted.
    asks.mockClear();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(asks).not.toHaveBeenCalled();
  });

  it.each(["Try again", "the page's own ask"])("pays no heed to the other answer when %s was quicker", async (quicker) => {
    const fetched = await refusedThenSignedIn();
    // The slower one of the two is refused, and late.
    let refuse = (): void => undefined;
    fetched.mockImplementationOnce(() => new Promise<Response>((resolve) => (refuse = () => resolve(new Response(null, { status: 401 })))));
    const itAsks = () => vi.advanceTimersByTimeAsync(10_000);
    const slower = quicker === "Try again" ? itAsks : async () => tryAgain();
    await slower();
    await vi.waitFor(() => expect(fetched).toHaveBeenCalledTimes(2));
    if (quicker === "Try again") tryAgain();
    else await itAsks();
    await vi.waitFor(() => expect(sockets).toHaveLength(2));
    sockets[1]?.onopen?.();

    const messages = vi.mocked(toast.error).mock.calls.length;
    refuse();
    await vi.advanceTimersByTimeAsync(30_000);
    // Nothing is said of a lost connection over one that stands.
    expect(toast.error).toHaveBeenCalledTimes(messages);
    expect(sockets).toHaveLength(2);
    expect(fetched).toHaveBeenCalledTimes(3);
  });

  it("opens no socket while the browser holds no sign-in, and one after a new sign-in", async () => {
    sockets[0]?.onopen?.();
    localStorage.clear();
    // An answer that would pass if the page asked.
    const answered = vi.fn(async (path: string) => {
      const nonce = new URL(path, "http://host.localhost").searchParams.get("nonce")!;
      const key = createHash("sha256").update("none").digest("hex");
      return Response.json({ proof: createHmac("sha256", key).update(nonce).digest("hex") });
    });
    vi.stubGlobal("fetch", answered);
    sockets[0]?.onclose?.();

    await vi.advanceTimersByTimeAsync(2_000);
    await vi.waitFor(() => expect(lastMessage()?.description).toContain("no longer accepts"));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(answered).not.toHaveBeenCalled();
    expect(sockets).toHaveLength(1);

    // As another tab of this browser stores one.
    vi.stubGlobal("fetch", vi.fn(host.proof));
    localStorage.setItem(WEB_SESSION_STORAGE_KEY, host.signIn());
    await vi.advanceTimersByTimeAsync(10_000);
    await vi.waitFor(() => expect(sockets).toHaveLength(2));
    sockets[1]?.onopen?.();
  });

  it("sends its sign-in to nobody who cannot show that it is the host it lost", async () => {
    const fetched = vi.fn(async (_path: string, _init?: RequestInit) => Response.json({ proof: "0".repeat(64) }));
    vi.stubGlobal("fetch", fetched);
    sockets[0]?.onopen?.();
    sockets[0]?.onclose?.();

    await vi.advanceTimersByTimeAsync(10_000);
    await expect(window.__APIWEAVE_IPC__?.invoke("workflows", "list", undefined)).rejects.toThrow("APIWeave is not running");

    expect(sockets).toHaveLength(1);
    await vi.waitFor(() => expect(fetched.mock.calls.length).toBeGreaterThan(1), { timeout: 5_000 });
    for (const [path, init] of fetched.mock.calls) {
      expect(path).toContain(WEB_PROOF_PATH);
      expect(init?.headers).toBeUndefined();
      // Asked on a connection that nothing else is sent over.
      expect(init?.credentials).toBe("omit");
    }
  });

  it("sends nothing after it lost a host whose sign-ins end with it, until the person asks", async () => {
    const meta = document.createElement("meta");
    meta.name = WEB_SIGN_INS_END_META;
    meta.content = "Run the program again.";
    document.head.append(meta);
    const fetched = vi.fn(host.proof);
    vi.stubGlobal("fetch", fetched);
    const webCrypto = crypto;
    const refetch = vi.fn();
    onAgentWrite(refetch);
    try {
      sockets[0]?.onopen?.();
      sockets[0]?.onclose?.();
      vi.advanceTimersByTime(60_000);
      expect(sockets).toHaveLength(1);
      await expect(window.__APIWEAVE_IPC__?.invoke("workflows", "list", undefined)).rejects.toThrow("Not connected to APIWeave.");
      expect(fetched).not.toHaveBeenCalled();

      expect(lastMessage()?.description).toContain("Run the program again.");
      // A browser without Web Crypto can check nothing, says so, and can be asked again.
      vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) });
      tryAgain();
      expect(lastMessage()?.action).toMatchObject({ label: "Trying…" });
      await vi.waitFor(() => expect(lastMessage()?.description).toContain("cannot check"));
      expect(lastMessage()?.action).toMatchObject({ label: "Try again" });
      vi.stubGlobal("crypto", webCrypto);

      tryAgain();
      await vi.advanceTimersByTimeAsync(0);
      // Asked to show itself first, without the sign-in.
      await vi.waitFor(() => expect(sockets).toHaveLength(2));
      expect(fetched).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(WEB_PROOF_PATH), { credentials: "omit", signal: expect.any(AbortSignal) });
      sockets[1]?.onopen?.();
      expect(refetch).toHaveBeenCalledWith({ domain: "workflows", action: "reconnect" });
    } finally {
      meta.remove();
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
    await reconnect();
    sockets[1]?.onopen?.();

    expect(onEvent.mock.calls.map(([event]) => event.data)).toEqual(["replay", "\u001bc"]);
    const again = sockets[1]?.send.mock.calls.map(([message]) => JSON.parse(message)) ?? [];
    expect(again.find(({ channel }) => channel === "agents:attachStream")?.args[0]).toBe("s1");
  });

  it("tells the app when a tab gets unsaved work and when it has none, and again on a new connection", async () => {
    const sent = (socket: FakeSocket | undefined) =>
      socket!.send.mock.calls.map(([message]) => JSON.parse(message) as { channel: string; args: unknown[] }).filter((m) => m.channel === "web:noteUnsaved").map((m) => m.args[0]);
    sockets[0]?.onopen?.();
    const tab = { id: "w1", workflowId: "w1", workspaceId: "ws", name: "Flow", isDirty: false };

    useTabStore.setState({ tabs: [tab] });
    useTabStore.setState({ tabs: [{ ...tab, isDirty: true }] });
    useTabStore.setState({ tabs: [{ ...tab, isDirty: true, name: "Renamed" }] });
    expect(sent(sockets[0])).toEqual([true]);

    sockets[0]?.onclose?.();
    await reconnect();
    sockets[1]?.onopen?.();
    expect(sent(sockets[1])).toEqual([true]);

    useTabStore.setState({ tabs: [] });
    expect(sent(sockets[1])).toEqual([true, false]);
  });
});
