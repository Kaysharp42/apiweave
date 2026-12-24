import { describe, expect, it } from "vitest";
import { branchRunProblem } from "./branchRunProblem";

describe("branchRunProblem", () => {
  it("passes only a completed run of the workflow as it is now", () => {
    const run = (status: string, editedSince = false) => ({
      runId: "r",
      status,
      startedAt: "",
      editedSince,
    });
    expect(
      [null, run("completed", true), run("completed"), run("pending"), run("failed")].map(
        branchRunProblem,
      ),
    ).toEqual([
      "has not run on this branch",
      "was edited since its last run",
      null,
      "is still running",
      "did not pass its last run",
    ]);
  });
});
