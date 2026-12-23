import { describe, expect, it } from "vitest";
import type { WorkflowListItem } from "../../types/WorkflowListItem";
import type { Project } from "../../types/Project";
import type { ScopedEnvironment } from "../../types/ScopedEnvironment";
import {
  projectMoveWarnings,
  secretMoveWarnings,
  workflowMoveWarnings,
} from "../workspaceMoveWarnings";

function workflow(): WorkflowListItem {
  return {
    workflowId: "wf-1",
    workspaceId: "ws-1",
    name: "Checkout",
    description: null,
    collectionId: null,
    selectedEnvironmentId: null,
    rev: 1,
    nodeCount: 0,
    callTargetIds: [],
  };
}

function project(collectionId: string, name: string): Project {
  return { collectionId, name } as unknown as Project;
}

function environment(environmentId: string, name: string): ScopedEnvironment {
  return { environmentId, name } as unknown as ScopedEnvironment;
}

describe("workflowMoveWarnings", () => {
  it("says nothing when the workflow has no workspace-scoped references", () => {
    expect(workflowMoveWarnings(workflow(), [], [])).toEqual([]);
  });

  it("names the project and environment it is about to lose", () => {
    const warnings = workflowMoveWarnings(
      { ...workflow(), collectionId: "col-1", selectedEnvironmentId: "env-1" },
      [project("col-1", "Payments")],
      [environment("env-1", "Staging")],
    );

    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toContain('"Payments"');
    expect(warnings[1]).toContain('"Staging"');
  });

  it("still reports a reference it cannot name", () => {
    // The sidebar's project list depends on which tab was last refreshed, so an
    // unresolvable id must degrade to an unnamed warning, never to silence.
    const warnings = workflowMoveWarnings(
      { ...workflow(), collectionId: "col-gone", selectedEnvironmentId: "env-gone" },
      [],
      [],
    );

    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toContain("its current project");
    expect(warnings[1]).toContain("selected environment is cleared");
  });

  it("counts every call target, since a lone workflow takes none with it", () => {
    const warnings = workflowMoveWarnings(
      {
        ...workflow(),
        callTargetIds: ["wf-2", "wf-3"],
      },
      [],
      [],
    );

    expect(warnings).toEqual([
      "2 Call workflow nodes lose their targets and need new ones picked.",
    ]);
  });
});

describe("secretMoveWarnings", () => {
  it("says the value leaves the workspace it stops resolving in", () => {
    expect(secretMoveWarnings("STRIPE_KEY")[0]).toBe(
      "The encrypted value moves with it — it stops resolving in the workspace it leaves.",
    );
  });

  it("substitutes the name into the refusal sentence", () => {
    expect(secretMoveWarnings("STRIPE_KEY")[1]).toBe(
      "Runs there that use {{secrets.STRIPE_KEY}} are refused until a secret named STRIPE_KEY has a value in their scope again.",
    );
  });

  it("never claims a request goes out with the placeholder unresolved", () => {
    // The run-input check refuses the run before anything is sent, so the old
    // "will go out with the placeholder unresolved" wording was a lie.
    for (const warning of secretMoveWarnings("STRIPE_KEY")) {
      expect(warning).not.toContain("unresolved");
      expect(warning).not.toContain("go out");
    }
  });
});

describe("projectMoveWarnings", () => {
  it("says nothing for an empty project", () => {
    expect(projectMoveWarnings([], [])).toEqual([]);
  });

  it("counts the workflows travelling and the environments cleared", () => {
    const members = [
      { ...workflow(), workflowId: "wf-1", selectedEnvironmentId: "env-1" },
      { ...workflow(), workflowId: "wf-2", selectedEnvironmentId: "env-1" },
      { ...workflow(), workflowId: "wf-3" },
    ];

    const warnings = projectMoveWarnings(members, [environment("env-1", "Staging")]);

    expect(warnings[0]).toBe("3 workflows move with the project.");
    expect(warnings[1]).toBe(
      "Selected environments are cleared on 2 workflows (Staging).",
    );
  });

  it("only counts calls that point outside the project", () => {
    const members = [
      { ...workflow(), workflowId: "wf-1", callTargetIds: ["wf-2"] },
      { ...workflow(), workflowId: "wf-2", callTargetIds: ["wf-outside"] },
    ];

    const warnings = projectMoveWarnings(members, []);

    // wf-1 → wf-2 travels with the project and survives; wf-2 → wf-outside does not.
    expect(warnings).toEqual([
      "2 workflows move with the project.",
      "1 Call workflow node targets a workflow outside this project and loses that target.",
    ]);
  });
});
