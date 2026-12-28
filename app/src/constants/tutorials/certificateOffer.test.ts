import { afterAll, describe, expect, it, vi } from "vitest";

// Both lists are read when their modules load, so each case loads them afresh.
describe("a page whose host accepts no certificate file", () => {
  afterAll(() => {
    document.head.innerHTML = "";
  });

  it.each([
    ["certificates", true],
    ["", false],
  ])("offered %j, has the network lesson and names client certificates: %s", async (offered, there) => {
    document.head.innerHTML = `<meta name="apiweave-offers" content="${offered}">`;
    vi.resetModules();
    const { findTutorialLesson } = await import("./curriculum");
    const { APP_SETTINGS_SECTIONS } = await import("../appSettingsSections");

    expect(findTutorialLesson("network") !== null).toBe(there);
    expect(APP_SETTINGS_SECTIONS["network"]!.subtitle.includes("client")).toBe(there);
  });
});
