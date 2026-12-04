import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AppContext } from "../../../contexts/AppContext";
import { AppearanceSettingsPanel } from "../AppearanceSettingsPanel";
import { THEME_LABELS, THEME_ORDER } from "../../../constants/interfaceThemes";
import type { ThemePreference } from "../../../types";

function renderPanel(themePreference: ThemePreference, darkMode = false) {
  const setThemePreference = vi.fn();
  render(
    <AppContext.Provider
      value={{
        darkMode,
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
  it("is a gallery of every theme, named once by the card title", () => {
    renderPanel("system");

    expect(
      screen.getByRole("heading", { level: 2, name: "Theme" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Pick a theme. Follow system switches between Light and Dark with your OS.",
      ),
    ).toBeInTheDocument();

    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(THEME_ORDER.length);
    for (const theme of THEME_ORDER) {
      expect(
        screen.getByRole("radio", { name: THEME_LABELS[theme] }),
      ).toBeInTheDocument();
    }

    // The old dropdown and the sidebar footer button shared the accessible
    // name "Theme: <current>"; the gallery has no such button.
    expect(
      screen.queryByRole("button", { name: /^Theme:/ }),
    ).not.toBeInTheDocument();
  });

  it("stores the theme the user picks", async () => {
    const user = userEvent.setup();
    const { setThemePreference } = renderPanel("system");

    await user.click(
      screen.getByRole("radio", { name: "Catppuccin Mocha" }),
    );

    expect(setThemePreference).toHaveBeenCalledWith("catppuccin-mocha");
  });

  it("shows the current preference as the checked tile", () => {
    renderPanel("catppuccin-frappe", true);

    expect(
      screen.getByRole("radio", { name: "Catppuccin Frappé" }),
    ).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("Now Dark")).toBeInTheDocument();
  });
});
