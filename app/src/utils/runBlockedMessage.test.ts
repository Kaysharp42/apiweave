import { describe, expect, it } from "vitest";
import type { WorkflowDiagnostic } from "@shared/types/WorkflowDiagnostic";
import { runBlockedMessage } from "./runBlockedMessage";

const problem = (code: string, message: string) => ({ code, message }) as WorkflowDiagnostic;

describe("runBlockedMessage", () => {
  it("counts the steps that need review and caps the other problems", () => {
    const review = Array.from({ length: 15 }, () => problem("browser_needs_review", "Needs review"));
    const others = ["a", "b", "c", "d", "e"].map((message) => problem("assertion_invalid", message));

    expect(runBlockedMessage([...review, ...others], () => "Check total")).toBe(
      "Run blocked: 15 steps need review. Repair or delete them before running. | Check total: a | Check total: b | Check total: c | 2 more problems",
    );
  });
});
