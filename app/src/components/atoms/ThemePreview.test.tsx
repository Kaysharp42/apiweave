import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { ThemePreview } from "./ThemePreview";

function pictures(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>("[data-theme-preview]"),
  );
}

describe("ThemePreview", () => {
  it("paints light on the base block without an interface attribute", () => {
    const { container } = render(<ThemePreview theme="light" />);

    const [picture] = pictures(container);
    expect(picture).toHaveAttribute("data-theme", "apiweave");
    expect(picture).not.toHaveAttribute("data-interface-theme");
  });

  it("layers an interface theme over the dark block", () => {
    const { container } = render(<ThemePreview theme="oled" />);

    const [picture] = pictures(container);
    expect(picture).toHaveAttribute("data-theme", "apiweave-dark");
    expect(picture).toHaveAttribute("data-interface-theme", "oled");
  });

  it("splits system into a light half and a dark half", () => {
    const { container } = render(<ThemePreview theme="system" />);

    const halves = pictures(container);
    expect(halves).toHaveLength(2);
    expect(halves[0]).toHaveAttribute("data-theme", "apiweave");
    expect(halves[1]).toHaveAttribute("data-theme", "apiweave-dark");
  });

  it("is decoration: hidden from assistive tech and wordless", () => {
    const { container } = render(<ThemePreview theme="catppuccin-mocha" />);

    expect(container.textContent).toBe("");
    expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");
    expect(pictures(container)[0]).toHaveAttribute("aria-hidden", "true");
  });
});
