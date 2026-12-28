import { afterAll, describe, expect, it, vi } from "vitest";

/** Where APIWeave is the name of a format, not of the product a host names. */
const FORMAT = /APIWeave (workspace repository|workflow|1\.6)|newer APIWeave/g;

// The texts are read when their modules load.
describe("what a host that names the product shows", () => {
  afterAll(() => {
    document.head.innerHTML = "";
  });

  it("says its name, and nothing of the desktop app, in every lesson and setting it offers", async () => {
    document.head.innerHTML =
      '<meta name="apiweave-offers" content="auto-commit-start folder-window run-files local-paths"><meta name="apiweave-name" content="Zed">';
    vi.resetModules();
    const { TUTORIAL_CHAPTERS } = await import("./curriculum");
    const { APP_SETTINGS_SECTIONS } = await import("../appSettingsSections");
    const texts: string[] = [];
    const read = (value: unknown, where: string): void => {
      if (typeof value === "string") texts.push(`${where}: ${value}`);
      else if (value !== null && typeof value === "object") for (const [key, inner] of Object.entries(value)) read(inner, `${where}.${key}`);
    };
    for (const chapter of TUTORIAL_CHAPTERS) for (const lesson of chapter.lessons) read(lesson, lesson.id);
    read(APP_SETTINGS_SECTIONS, "settings");

    expect(texts.join("\n")).toContain("Zed");
    // Lower case is the command and the files, which keep their names.
    expect(texts.filter((text) => /APIWeave/.test(text.replace(FORMAT, "")) || /desktop (app|UI|bundle|window)|%APPDATA%/i.test(text))).toEqual([]);
  });
});
