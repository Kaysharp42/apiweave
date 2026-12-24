import { describe, expect, it } from "vitest";
import type { BranchReviewChange } from "@shared/types/BranchReviewChange";
import type { LoadedBranchReview } from "../types";
import { groupBranchChanges } from "./groupBranchChanges";

const change = (
  kind: BranchReviewChange["kind"],
  name: string,
  recordId: string | null,
): BranchReviewChange => ({ kind, change: "changed", name, path: name, recordId, lastRun: null });

describe("groupBranchChanges", () => {
  it("puts a project's own change first under it, then what has no project by kind", () => {
    const loaded = {
      review: {
        changes: [
          change("workspace", "Settings", null),
          change("environment", "Staging", "e1"),
          change("workflow", "Loose", "w2"),
          change("workflow", "Pay", "w1"),
          change("workflow", "Gone", null),
          change("project", "Shop", "p1"),
        ],
      },
      workflows: new Map([["w1", { collectionId: "p1" }], ["w2", {}]]),
      projects: [{ collectionId: "p1", name: "Shop" }],
    } as unknown as LoadedBranchReview;

    expect(
      groupBranchChanges(loaded).map(({ title, project, changes }) => [
        title,
        project,
        changes.map(({ name }) => name),
      ]),
    ).toEqual([
      ["Shop", true, ["Shop", "Pay"]],
      ["Workflows", false, ["Loose", "Gone"]],
      ["Environments", false, ["Staging"]],
      ["Workspace", false, ["Settings"]],
    ]);
  });
});
