import { afterEach, describe, expect, it, vi } from "vitest";
import { requireWebSession, sessionToken } from "./webSession";

const json = (body: unknown) => new Response(JSON.stringify(body));
const none = () => new Response(null, { status: 204 });

describe("requireWebSession", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is told nothing by a host that keeps nothing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => none()));

    expect(await requireWebSession()).toBeNull();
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
