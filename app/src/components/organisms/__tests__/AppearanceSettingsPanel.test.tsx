import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AppContext } from "../../../contexts/AppContext";
import { AppearanceSettingsPanel } from "../AppearanceSettingsPanel";
import type { ThemePreference } from "../../../types";

function renderPanel(themePreference: ThemePreference) {
  const setThemePreference = vi.fn();
  render(
    <AppContext.Provider
      value={{
        darkMode: false,
        themePreference,
        setThemePreference,
        autoSaveEnabled: true,
        setAutoSaveEnabled: vi.fn(),
      }}
    >
      <AppearanceSettingsPanel />
    </AppContext.Provider>,
  );
  return { setThemePreference };
}

describe("AppearanceSettingsPanel", () => {
  it("shows the current theme and explains what the choice does", () => {
    renderPanel("system");

    expect(
      screen.getByRole("button", { name: "Theme: Follow system" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Follow system switches with your OS light or dark setting. A named theme stays put.",
      ),
    ).toBeInTheDocument();
  });

  it("offers every theme and stores the chosen one", async () => {
    const user = userEvent.setup();
    const { setThemePreference } = renderPanel("system");

    await user.click(
      screen.getByRole("button", { name: "Theme: Follow system" }),
    );

    for (const label of [
      "Light",
      "Dark",
      "OLED",
      "Mono",
      "Catppuccin Frappé",
      "Catppuccin Macchiato",
    ]) {
      expect(screen.getByRole("option", { name: label })).toBeInTheDocument();
    }

    await user.click(screen.getByRole("option", { name: "Catppuccin Mocha" }));

    expect(setThemePreference).toHaveBeenCalledWith("catppuccin-mocha");
  });
});
