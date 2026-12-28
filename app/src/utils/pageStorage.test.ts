import { isPageKey } from "@shared/constants/pageMemory";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { canvasTips } from "../canvas/tips";

const remember = vi.fn<(key: string, value: string | null) => Promise<null>>();
let remembered: Record<string, string> | null;

vi.mock("./apiweaveClient", () => ({ apiweave: { app: { remember } } }));
vi.mock("./isWebInterface", () => ({ isWebInterface: () => true }));
vi.mock("./webSession", () => ({ requireWebSession: async () => remembered }));

const load = async () => (await import("./pageStorage")).pageStorage;

describe("pageStorage", () => {
  beforeEach(() => {
    vi.resetModules();
    remember.mockReset().mockResolvedValue(null);
    localStorage.clear();
    remembered = { defaultEnvironment: "env-1" };
  });

  it("holds what the host remembered, and sends it each change once and in order", async () => {
    const storage = await load();
    expect(storage.getItem("defaultEnvironment")).toBe("env-1");

    storage.setItem("defaultEnvironment", "env-1");
    storage.setItem("themePreference", "dark");
    storage.removeItem("defaultEnvironment");
    storage.removeItem("defaultEnvironment");

    await vi.waitFor(() => expect(remember).toHaveBeenCalledTimes(2));
    expect(remember.mock.calls).toEqual([
      ["themePreference", "dark"],
      ["defaultEnvironment", null],
    ]);
    expect(storage.keys()).toEqual(["themePreference"]);
    expect(localStorage.length).toBe(0);
  });

  it("sends a change only when the one before it has arrived", async () => {
    let arrive = (): void => undefined;
    remember.mockImplementationOnce(() => new Promise((resolve) => (arrive = () => resolve(null))));
    const storage = await load();

    storage.setItem("themePreference", "dark");
    storage.setItem("themePreference", "light");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(remember).toHaveBeenCalledTimes(1);

    arrive();
    await vi.waitFor(() => expect(remember).toHaveBeenCalledTimes(2));
  });

  it("has a key a host takes for every tip of the canvas", () => {
    for (const { id } of canvasTips) {
      expect(isPageKey(`apiweave.canvasTips.dismissed.${id}`), id).toBe(true);
    }
  });

  it("goes on when a change cannot be sent", async () => {
    remember.mockRejectedValueOnce(new Error("disk full"));
    const storage = await load();

    storage.setItem("themePreference", "dark");
    storage.setItem("themePreference", "light");

    await vi.waitFor(() => expect(remember).toHaveBeenCalledTimes(2));
    expect(storage.getItem("themePreference")).toBe("light");
  });

  it("is the browser's storage where the host keeps nothing", async () => {
    remembered = null;
    const storage = await load();

    storage.setItem("themePreference", "dark");

    expect(localStorage.getItem("themePreference")).toBe("dark");
    expect(storage.keys()).toEqual(["themePreference"]);
    expect(remember).not.toHaveBeenCalled();
  });
});
