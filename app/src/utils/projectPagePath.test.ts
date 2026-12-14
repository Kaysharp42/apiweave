import { describe, expect, it } from "vitest";
import { projectPagePath } from "./projectPagePath";

describe("projectPagePath", () => {
  it("builds the one route shape a project page has", () => {
    expect(projectPagePath("checkout", "project-1")).toBe(
      "/personal/checkout/projects/project-1",
    );
  });

  it("keeps the workspace the row belongs to, not a default", () => {
    expect(projectPagePath("acme-team", "project-2")).toBe(
      "/personal/acme-team/projects/project-2",
    );
  });
});
