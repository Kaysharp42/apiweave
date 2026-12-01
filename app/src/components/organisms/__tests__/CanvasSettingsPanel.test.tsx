import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AppContext } from "../../../contexts/AppContext";
import { CanvasSettingsPanel } from "../CanvasSettingsPanel";
import useCanvasPrefsStore from "../../../stores/CanvasPrefsStore";

beforeEach(() => {
  useCanvasPrefsStore.setState({ minimapVisible: false });
});

function renderPanel(autoSaveEnabled: boolean) {
  const setAutoSaveEnabled = vi.fn();
  const setThemePreference = vi.fn();
  render(
    <AppContext.Provider
      value={{
        darkMode: false,
        themePreference: "system",
        setThemePreference,
        autoSaveEnabled,
        setAutoSaveEnabled,
      }}
    >
      <CanvasSettingsPanel />
    </AppContext.Provider>,
  );
  return { setAutoSaveEnabled, setThemePreference };
}

describe("CanvasSettingsPanel auto-save", () => {
  it("shows the auto-save setting and turns it off", async () => {
    const user = userEvent.setup();
    const { setAutoSaveEnabled } = renderPanel(true);

    const toggle = screen.getByRole("switch", { name: "Auto-save" });
    expect(toggle).toBeChecked();
    expect(screen.getByText(/700 ms after you stop editing/)).toBeInTheDocument();

    await user.click(toggle);

    expect(setAutoSaveEnabled).toHaveBeenCalledWith(false);
  });

  it("shows an unchecked switch when auto-save is off", () => {
    renderPanel(false);

    expect(screen.getByRole("switch", { name: "Auto-save" })).not.toBeChecked();
  });

  it("keeps the canvas preferences in the same panel", () => {
    renderPanel(true);

    expect(
      screen.getByRole("switch", { name: "Snap to grid" }),
    ).toBeInTheDocument();
  });

  it("keeps the minimap off until the user asks for it", async () => {
    const user = userEvent.setup();
    renderPanel(true);

    const toggle = screen.getByRole("switch", { name: "Show minimap" });
    expect(toggle).not.toBeChecked();

    await user.click(toggle);

    expect(useCanvasPrefsStore.getState().minimapVisible).toBe(true);
  });

  it("toggles a switch by clicking the row's text", async () => {
    const user = userEvent.setup();
    useCanvasPrefsStore.setState({ tipsEnabled: true });
    renderPanel(true);

    await user.click(screen.getByText("Contextual canvas tips"));

    expect(useCanvasPrefsStore.getState().tipsEnabled).toBe(false);
  });

  it("offers every theme and defaults to Follow system", async () => {
    const user = userEvent.setup();
    const { setThemePreference } = renderPanel(true);

    expect(
      screen.getByRole("button", { name: "Theme: Follow system" }),
    ).toBeInTheDocument();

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
