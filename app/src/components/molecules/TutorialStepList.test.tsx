import { describe, expect, test } from "vitest";
import { render, screen } from "@testing-library/react";
import { TutorialStepList } from "./TutorialStepList";

function step(title: string) {
  return { title, instruction: `${title} instruction` };
}

describe("TutorialStepList", () => {
  test("numbers sit on a raised plate so they read on the page ground", () => {
    render(<TutorialStepList steps={[step("One"), step("Two")]} ordered />);

    const one = screen.getByText("1");
    // A well's recess is invisible on the dark page ground; the step number is
    // a plate, not a hole.
    expect(one).toHaveClass("bg-surface-raised");
    expect(one).not.toHaveClass("bg-well");
  });
});
