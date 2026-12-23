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
  render(
    <AppContext.Provider
      value={{
        darkMode: false,
        themePreference: "system",
        setThemePreference: vi.fn(),
        autoSaveEnabled,
        setAutoSaveEnabled,
      }}
    >
      <CanvasSettingsPanel />
    </AppContext.Provider>,
  );
  return { setAutoSaveEnabled };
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

  it("offers no theme control — the theme lives on Settings › Appearance", () => {
    renderPanel(true);

    expect(
      screen.queryByRole("button", { name: /Theme/ }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Appearance")).not.toBeInTheDocument();
  });
});
