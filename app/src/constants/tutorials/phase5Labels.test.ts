import { describe, expect, it } from "vitest";
import { TUTORIAL_LESSONS, findTutorialLesson } from "./curriculum";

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

  it("quotes the path-variable hint and URL syntax the node uses", () => {
    const copy = lessonCopy("http-requests");
    // The runner fills `{id}` from the row; a colon segment is left in the URL.
    expect(copy).toContain("Use {name} in URL");
    expect(copy).toContain("/users/{id}");
    expect(copy).not.toContain(":varName");
    expect(copy).not.toContain("/users/:id");
  });
});

/**
 * Phase 4 put the shell's labels in sentence case. A lesson that names a control
 * must name it as the user reads it, so the old title-case spellings may not
 * come back.
 */
describe("Phase 4 shell labels in the tutorials", () => {
  const allCopy = JSON.stringify(TUTORIAL_LESSONS);

  it.each([
    "New Workflow",
    "New Project",
    "Add Nodes",
    "Keyboard Shortcuts",
    "Save Order",
    "HAR File",
    "Add to Nodes",
    "Create Project",
    "Saved Presets",
    "Base Environment",
    "Random Jitter",
    "AI Prompt",
    "Resolved secrets",
    "HTTP Requests",
    "Control Flow",
    "Add Assertion",
    "Quick Add",
  ])("no lesson says %s", (label) => {
    expect(allCopy).not.toContain(label);
  });

  it("does not say a run is written to History", () => {
    expect(allCopy).not.toContain("written to History");
  });
});

/**
 * L7: node kinds are named in sentence case, from `constants/NodeKinds.ts`.
 * A lesson describes what the user reads on the canvas, so the old title-case
 * spellings may not come back.
 */
describe("L7 node kind names in the tutorials", () => {
  const allCopy = JSON.stringify(TUTORIAL_LESSONS);

  it.each([
    "HTTP Request",
    "Http Request",
    "SSE Stream",
    "gRPC Call",
    "Call Workflow",
    "Group Frame",
  ])("no lesson says %s", (label) => {
    expect(allCopy).not.toContain(label);
  });

  it("names the frame kind Frame", () => {
    expect(lessonCopy("canvas")).toContain("Layout (Frame)");
  });
});

/**
 * L9: the node editor's own labels are sentence case too. A lesson that names
 * an auth type or a merge strategy must name it as the picker shows it.
 */
describe("L9 sentence-case node labels in the tutorials", () => {
  const allCopy = JSON.stringify(TUTORIAL_LESSONS);

  it.each([
    "Bearer Token",
    "Basic Auth",
    "API Key",
    "Wait for All",
    "Wait for Any",
    "First Completes",
  ])("no lesson says %s", (label) => {
    expect(allCopy).not.toContain(label);
  });
});
