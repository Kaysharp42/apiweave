import { afterAll, describe, expect, it, vi } from "vitest";

/** What the lessons promise where history starts by itself. */
const BY_ITSELF = [
  "Click Track this workspace. The first commit",
  "Leave Commit automatically on",
  "on its own schedule",
  "git did not know who you are when tracking started",
  "later cycles push your commits",
  "Tracked      auto mode",
  "tracked in auto mode",
];

// The texts are read when their modules load, so each case loads them afresh.
describe("what the lessons say of commits", () => {
  afterAll(() => {
    document.head.innerHTML = "";
  });

  it.each([
    ["starts by itself", "auto-commit-start", BY_ITSELF],
    ["starts by hand", "", [] as string[]],
  ])("fits a host whose history %s", async (_how, offered, says) => {
    document.head.innerHTML = `<meta name="apiweave-offers" content="${offered}">`;
    vi.resetModules();
    const { findTutorialLesson } = await import("./curriculum");
    const lessons = ["git-track", "git-remote", "git-open"].map((id) => JSON.stringify(findTutorialLesson(id))).join("\n");

    for (const sentence of BY_ITSELF) expect(lessons.includes(sentence), sentence).toBe(says.includes(sentence));
  });
});
