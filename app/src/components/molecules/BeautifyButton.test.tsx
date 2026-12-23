import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { BeautifyButton } from "./BeautifyButton";

describe("BeautifyButton", () => {
  it("keeps its 30px chrome size by default", () => {
    render(<BeautifyButton value="{}" onChange={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Format JSON" }).className).toContain(
      "h-7.5",
    );
  });

  it("takes the node's 24px size when the node passes it", () => {
    render(<BeautifyButton size="xs" value="{}" onChange={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Format JSON" }).className).toContain(
      "h-6",
    );
  });
});
