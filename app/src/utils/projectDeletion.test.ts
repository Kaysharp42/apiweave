import { describe, expect, it } from "vitest";
import { IpcError } from "./apiweaveClient";
import {
  PROJECT_DELETE_REQUIRES_EMPTY,
  PROJECT_DELETE_STILL_HAS_WORKFLOWS,
  projectDeleteFailureMessage,
} from "./projectDeletion";

describe("project delete copy", () => {
  it("states the rule the service enforces, and never promises unassignment", () => {
    expect(PROJECT_DELETE_REQUIRES_EMPTY).toContain(
      "can only be deleted when it has no workflows",
    );
    expect(PROJECT_DELETE_REQUIRES_EMPTY).toContain("Move or remove them first");
    expect(PROJECT_DELETE_REQUIRES_EMPTY).not.toMatch(/unassigned/i);
  });
});

describe("projectDeleteFailureMessage", () => {
  it("explains a conflict as workflows still attached to the project", () => {
    expect(
      projectDeleteFailureMessage(
        new IpcError("conflict", "Cannot delete collection. 2 workflow(s) are still in it."),
      ),
    ).toBe(PROJECT_DELETE_STILL_HAS_WORKFLOWS);
  });

  it("keeps any other failure's own message", () => {
    expect(
      projectDeleteFailureMessage(new IpcError("not_found", "project not found")),
    ).toBe("project not found");
    expect(projectDeleteFailureMessage(new Error("bridge unavailable"))).toBe(
      "bridge unavailable",
    );
  });

  it("falls back when there is no message to show", () => {
    expect(projectDeleteFailureMessage("nope")).toBe("Error deleting project");
  });
});
