import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WEB_SIGNED_OUT_PATH } from "@shared/constants/webInterface";
import { requireWebSession, sessionToken } from "./webSession";

const json = (body: unknown) => new Response(JSON.stringify(body));
const none = () => new Response(null, { status: 204 });

describe("requireWebSession", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is told nothing by a host that keeps nothing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => none()));

    expect(await requireWebSession()).toBeNull();
  });

  describe("when the session is not simply told", () => {
    const replace = vi.fn();
    beforeEach(() => {
      vi.useFakeTimers();
      vi.stubGlobal("location", { replace, reload: vi.fn() });
      replace.mockReset();
      localStorage.clear();
      document.body.innerHTML = '<div id="root"></div>';
    });
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    /** Whether the page went on, and with what, once every try and pause is over. */
    async function wentOn(fetched: (path: string, init: RequestInit) => Promise<Response>) {
      vi.stubGlobal("fetch", vi.fn(fetched));
      const went = vi.fn();
      void requireWebSession().then(went);
      await vi.advanceTimersByTimeAsync(60_000);
      return went;
    }
    const tryAgain = () => document.querySelector("#root button")?.textContent;

    it.each([
      ["a POST", "POST"],
      ["a GET", "GET"],
    ])("leaves for the signed-out page when %s says 401", async (_what, refused) => {
      const went = await wentOn(async (_path, init) =>
        init.method === refused ? new Response(null, { status: 401 }) : none(),
      );

      expect(replace).toHaveBeenCalledWith(WEB_SIGNED_OUT_PATH);
      expect(went).not.toHaveBeenCalled();
    });

    it.each([
      ["fails", async () => Promise.reject(new TypeError("Failed to fetch"))],
      ["answers 500", async () => new Response("{}", { status: 500 })],
      ["answers 403", async () => new Response("{}", { status: 403 })],
      ["answers what cannot be read", async () => new Response("<html>", { status: 200 })],
    ])("never goes on as if the browser kept it when the read %s", async (_what, answer) => {
      const fetched = vi.fn(async (_path: string, init: RequestInit) =>
        init.method === "POST" ? none() : answer(),
      );

      const went = await wentOn(fetched);

      expect(went).not.toHaveBeenCalled();
      expect(fetched.mock.calls.filter(([, init]) => init.method === "GET")).toHaveLength(3);
      expect(tryAgain()).toBe("Try again");
    });

    it("goes on with what the host remembers when a later try gets it", async () => {
      let tries = 0;
      const went = await wentOn(async (_path, init) => {
        if (init.method === "POST") return none();
        tries += 1;
        return tries === 1 ? new Response(null, { status: 503 }) : json({ themePreference: "dark" });
      });

      expect(went).toHaveBeenCalledWith({ themePreference: "dark" });
      expect(tryAgain()).toBeUndefined();
    });

    it("gives up on an answer that never comes", async () => {
      vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
        const late = new AbortController();
        setTimeout(() => late.abort(), ms);
        return late.signal;
      });

      const went = await wentOn(
        (_path, init) =>
          new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted")))),
      );

      expect(went).not.toHaveBeenCalled();
      expect(tryAgain()).toBe("Try again");
    });
  });

  it("asks what the host remembers with the temporary token it just got", async () => {
    const fetched = vi.fn(async (_path: string, init: RequestInit) =>
      init.method === "POST"
        ? json({ token: "temporary" })
        : json({ themePreference: "dark" }),
    );
    vi.stubGlobal("fetch", fetched);

    expect(await requireWebSession()).toEqual({ themePreference: "dark" });
    expect(fetched.mock.calls[1]?.[1].headers).toEqual({
      Authorization: "Bearer temporary",
    });
    expect(sessionToken()).toBe("temporary");
  });
});
