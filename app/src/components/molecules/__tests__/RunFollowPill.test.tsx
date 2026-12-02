import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { RunFollowPill } from "../RunFollowPill";

describe("RunFollowPill", () => {
  it("offers to resume following and reports the press", async () => {
    const onResume = vi.fn();
    render(<RunFollowPill onResume={onResume} />);

    await userEvent.click(
      screen.getByRole("button", { name: "Resume follow" }),
    );
    expect(onResume).toHaveBeenCalledTimes(1);
  });

  it("layers its hover tint over the float instead of replacing it", () => {
    render(<RunFollowPill onResume={() => {}} />);

    // `bg-surface-hover` is translucent, so over a float it read as no change
    // in the dark themes. `bg-float-hover` paints the tint over the material.
    const pill = screen.getByRole("button", { name: "Resume follow" });
    expect(pill).toHaveClass("hover:bg-float-hover");
    expect(pill).not.toHaveClass("hover:bg-surface-overlay");
  });
});
