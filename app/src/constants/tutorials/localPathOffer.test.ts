import { afterAll, describe, expect, it, vi } from "vitest";

const PICKS = ["click Add CA certificate (PEM)", "then choose Certificate (PEM)", "with Add CA certificate (PEM)"];
const TYPES = ["under CA certificate file (PEM) and click Add", "then enter the full paths under Certificate (PEM)", "certificate under CA certificate file (PEM)"];

// The texts are read when their modules load, so each case loads them afresh.
describe("what the lessons and settings say of certificate files", () => {
  afterAll(() => {
    document.head.innerHTML = "";
  });

  it.each([
    ["a browser elsewhere", "", { lesson: false, client: false, says: [] as string[], fileRemote: false }],
    ["a browser on the host's computer", "local-paths", { lesson: true, client: true, says: TYPES, fileRemote: true }],
    ["the desktop app", "local-paths file-choice accounts", { lesson: true, client: true, says: PICKS, fileRemote: true }],
  ])("fits %s", async (_who, offered, page) => {
    document.head.innerHTML = `<meta name="apiweave-offers" content="${offered}">`;
    vi.resetModules();
    const { findTutorialLesson } = await import("./curriculum");
    const { APP_SETTINGS_SECTIONS } = await import("../appSettingsSections");
    const network = JSON.stringify(findTutorialLesson("network"));
    const grpc = JSON.stringify(findTutorialLesson("protocols"));
    const git = JSON.stringify(findTutorialLesson("git-remote"));

    expect(findTutorialLesson("network") !== null).toBe(page.lesson);
    expect(APP_SETTINGS_SECTIONS["network"]!.subtitle.includes("client")).toBe(page.client);
    for (const sentence of [...PICKS, ...TYPES]) expect(network.includes(sentence), sentence).toBe(page.says.includes(sentence));
    expect(grpc.includes("client certificate from"), "gRPC").toBe(page.client);
    expect(git.includes("file:///"), "file remote").toBe(page.fileRemote);
  });
});
