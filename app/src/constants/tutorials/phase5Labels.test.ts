import { describe, expect, it } from "vitest";
import { findTutorialLesson } from "./curriculum";

/** A lesson's copy, flattened: its steps, titles, detail and troubleshooting. */
function lessonCopy(id: string): string {
  const lesson = findTutorialLesson(id);
  expect(lesson).not.toBeNull();
  return JSON.stringify(lesson);
}

/**
 * Phase 5 renamed the node copy: the schema trigger is a warning sign whose
 * tooltip reads "Check the API", and the node field is "Path variables". Lessons describe what the user
 * will actually read on the canvas, so they move with it.
 */
describe("Phase 5 node labels in the tutorials", () => {
  it("describes the schema warning as the Check the API warning sign", () => {
    const copy = lessonCopy("openapi");
    expect(copy).toContain("Check the API");
    expect(copy).not.toContain("Check API badge");
    // The trigger is icon-only on the canvas; there is no chip to read.
    expect(copy).not.toContain("Check the API chip");
  });

  it("names the HTTP field Path variables", () => {
    const copy = lessonCopy("http-requests");
    expect(copy).toContain("Path variables");
    expect(copy).not.toContain("Path Variables");
  });
});
