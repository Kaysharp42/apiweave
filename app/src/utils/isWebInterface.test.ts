import { afterEach, describe, expect, it, vi } from "vitest";
import { isWebInterface } from "./isWebInterface";

describe("isWebInterface", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is true for any host's address, and false for the window and the development server", () => {
    for (const [address, expected] of [
      ["http://apiweave.localhost/", true],
      ["http://another-host.localhost:47280/", true],
      ["http://localhost:5173/", false],
      ["app://apiweave.localhost/", false],
      ["https://example.com/", false],
    ] as const) {
      vi.stubGlobal("window", { location: new URL(address) });
      expect(isWebInterface(), address).toBe(expected);
    }
  });
});
