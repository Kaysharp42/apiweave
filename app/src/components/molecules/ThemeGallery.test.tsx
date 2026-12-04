import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ThemeGallery } from "./ThemeGallery";
import { THEME_LABELS, THEME_ORDER } from "../../constants/interfaceThemes";
import type { ThemePreference } from "../../types";

function renderGallery(value: ThemePreference, darkMode = false) {
  const onChange = vi.fn();
  render(
    <ThemeGallery value={value} onChange={onChange} darkMode={darkMode} />,
  );
  return { onChange };
}

describe("ThemeGallery", () => {
  it("is one radiogroup named Theme with a visible name on every tile", () => {
    renderGallery("system");

    expect(
      screen.getByRole("radiogroup", { name: "Theme" }),
    ).toBeInTheDocument();

    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(THEME_ORDER.length);

    for (const theme of THEME_ORDER) {
      const radio = screen.getByRole("radio", { name: THEME_LABELS[theme] });
      expect(radio).toHaveTextContent(THEME_LABELS[theme]);
    }
  });

  it("marks the current choice and leaves it the only tab stop", () => {
    renderGallery("dark");

    const radios = screen.getAllByRole("radio");
    const checked = screen.getByRole("radio", { name: "Dark" });

    expect(checked).toHaveAttribute("aria-checked", "true");
    expect(checked).toHaveAttribute("tabindex", "0");

    for (const radio of radios) {
      if (radio === checked) continue;
      expect(radio).toHaveAttribute("aria-checked", "false");
      expect(radio).toHaveAttribute("tabindex", "-1");
    }
  });

  it("selects the next theme when an arrow moves onto it", async () => {
    const user = userEvent.setup();
    const { onChange } = renderGallery("dark");

    screen.getByRole("radio", { name: "Dark" }).focus();
    await user.keyboard("{ArrowRight}");

    expect(onChange).toHaveBeenCalledWith("oled");
  });

  it("wraps from the last theme to the first", async () => {
    const user = userEvent.setup();
    const { onChange } = renderGallery("catppuccin-mocha");

    screen.getByRole("radio", { name: "Catppuccin Mocha" }).focus();
    await user.keyboard("{ArrowRight}");

    expect(onChange).toHaveBeenCalledWith("system");
  });

  it("selects the focused tile with Space", async () => {
    const user = userEvent.setup();
    const { onChange } = renderGallery("system");

    screen.getByRole("radio", { name: "Mono" }).focus();
    await user.keyboard(" ");

    expect(onChange).toHaveBeenCalledWith("mono");
  });

  it("names the system tile's resolved theme", () => {
    renderGallery("system", true);

    expect(screen.getByText("Now Dark")).toBeInTheDocument();
  });

  it("names light for a light system theme", () => {
    renderGallery("system", false);

    expect(screen.getByText("Now Light")).toBeInTheDocument();
  });
});
