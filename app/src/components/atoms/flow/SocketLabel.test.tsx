import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { SocketLabel } from "./SocketLabel";

describe("SocketLabel", () => {
  it("is a hidden, non-hit-testable plate until it is revealed", () => {
    render(<SocketLabel>Pass</SocketLabel>);
    const label = screen.getByText("Pass");

    expect(label.className).toContain("aw-socket-label");
    expect(label.className).toContain("opacity-0");
    expect(label.className).toContain("pointer-events-none");
    expect(label.className).toContain("absolute");
    expect(label.className).toContain("text-2xs");
    // Handles have no accessible name; this text is the socket's only one.
    expect(label.closest("[aria-hidden='true']")).toBeNull();
  });

  it("opens into the node on either side of a socket", () => {
    const { rerender } = render(<SocketLabel side="right">Pass</SocketLabel>);
    // A right-edge socket's label sits to its left: inside the slab.
    expect(screen.getByText("Pass").className).toContain("right-full");
    expect(screen.getByText("Pass").className).toContain("mr-1.5");
    expect(screen.getByText("Pass").className).not.toContain("left-full");

    rerender(<SocketLabel side="left">in</SocketLabel>);
    // A left-edge socket's label mirrors it: to its right, inside the slab,
    // rather than spilling off the node's left edge.
    expect(screen.getByText("in").className).toContain("left-full");
    expect(screen.getByText("in").className).toContain("ml-1.5");
    expect(screen.getByText("in").className).not.toContain("right-full");

    // A label with no side keeps the common output-side placement.
    rerender(<SocketLabel>Pass</SocketLabel>);
    expect(screen.getByText("Pass").className).toContain("right-full");
  });

  it("keeps a status ink only for a label that names an outcome", () => {
    const { rerender } = render(<SocketLabel tone="success">Pass</SocketLabel>);
    expect(screen.getByText("Pass").className).toContain("text-status-success");

    rerender(<SocketLabel tone="error">Fail</SocketLabel>);
    expect(screen.getByText("Fail").className).toContain("text-status-error");

    rerender(<SocketLabel>ready</SocketLabel>);
    expect(screen.getByText("ready").className).toContain("text-text-secondary");
  });
});
