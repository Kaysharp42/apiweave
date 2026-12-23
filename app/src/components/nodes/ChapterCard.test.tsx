import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ChapterCard } from "./ChapterCard";

describe("ChapterCard", () => {
  it("opens, jumps to the failed step and renames", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const onOpenFailed = vi.fn();
    const onRename = vi.fn();
    render(
      <ChapterCard
        name="Orders"
        tint="blue"
        chapter={{
          total: 12,
          done: 8,
          status: "error",
          steps: [{ status: "error", isCall: true }],
          calls: ["a", "b", "c"].map((name) => ({ name, target: `GET /${name}` })),
          failedStep: { id: "s1", name: "Create order" },
        }}
        selected={false}
        onOpen={onOpen}
        onOpenFailed={onOpenFailed}
        onRename={onRename}
        onUngroup={vi.fn()}
      />,
    );
    expect(screen.getByRole("group", { name: "Orders, 12 steps, failed at Create order" })).toBeInTheDocument();

    // Two lines beside the failed step: one call, and how many are left out.
    expect(screen.getByText("GET /a")).toBeInTheDocument();
    expect(screen.getByText("+2 more")).toBeInTheDocument();

    await user.dblClick(screen.getByRole("button", { name: "Show failed step Create order" }));
    expect(onOpenFailed).toHaveBeenCalledWith("s1");
    expect(onOpen).not.toHaveBeenCalled();

    screen.getByRole("button", { name: "Open Orders" }).focus();
    await user.keyboard("{Enter}");
    expect(onOpen).toHaveBeenCalledOnce();

    await user.dblClick(screen.getByRole("button", { name: /^Chapter Orders/ }));
    await user.clear(screen.getByRole("textbox"));
    await user.keyboard("Checkout{Enter}");
    expect(onRename).toHaveBeenCalledWith("Checkout");
    expect(onOpen).toHaveBeenCalledOnce();
  });
});
