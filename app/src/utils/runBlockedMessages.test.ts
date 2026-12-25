import { describe, expect, it } from "vitest";
import type { WorkflowDiagnostic } from "@shared/types/WorkflowDiagnostic";
import { runBlockedMessages } from "./runBlockedMessages";

const problem = (code: string, message: string) => ({ code, message }) as WorkflowDiagnostic;

describe("runBlockedMessages", () => {
  it("counts the steps that need review in one message and gives every other problem its own", () => {
    const review = Array.from({ length: 15 }, () => problem("browser_needs_review", "Needs review"));

    expect(runBlockedMessages([...review, problem("x", "a"), problem("x", "b")], () => "Check total")).toEqual([
      "Run blocked: 15 steps need review. Repair or delete them before running.",
      "Run blocked: Check total: a",
      "Run blocked: Check total: b",
    ]);
  });
});
