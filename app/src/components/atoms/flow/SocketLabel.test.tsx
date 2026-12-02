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

  it("keeps a status ink only for a label that names an outcome", () => {
    const { rerender } = render(<SocketLabel tone="success">Pass</SocketLabel>);
    expect(screen.getByText("Pass").className).toContain("text-status-success");

    rerender(<SocketLabel tone="error">Fail</SocketLabel>);
    expect(screen.getByText("Fail").className).toContain("text-status-error");

    rerender(<SocketLabel>ready</SocketLabel>);
    expect(screen.getByText("ready").className).toContain("text-text-secondary");
  });
});
