import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ThemeMenu } from "./ThemeMenu";
import { AppContext } from "../../contexts/AppContext";
import { THEME_LABELS, THEME_ORDER } from "../../constants/interfaceThemes";
import type { ThemePreference } from "../../types";

/** The menu over a fixed preference: the context mock does not re-render, so
 * the chosen theme is whatever it started as unless a test says otherwise. */
function renderMenu(themePreference: ThemePreference = "dark") {
  const setThemePreference = vi.fn();
  render(
    <AppContext.Provider
      value={{
        darkMode: themePreference !== "light",
        themePreference,
        setThemePreference,
        autoSaveEnabled: true,
        setAutoSaveEnabled: vi.fn(),
      }}
    >
      <ThemeMenu />
    </AppContext.Provider>,
  );
  const trigger = screen.getByRole("button", {
    name: `Theme: ${THEME_LABELS[themePreference]}`,
  });
  return { setThemePreference, trigger };
}

async function openMenu(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: /^Theme: / }));
  return screen.getByRole("radiogroup", { name: "Theme" });
}

describe("ThemeMenu roles", () => {
  it("is one labelled single-choice group, with every theme and one checked", async () => {
    const user = userEvent.setup();
    renderMenu("catppuccin-mocha");

    const group = await openMenu(user);

    expect(group).toHaveAttribute("role", "radiogroup");
    expect(screen.getAllByRole("radio")).toHaveLength(THEME_ORDER.length);
    for (const preference of THEME_ORDER) {
      expect(
        screen.getByRole("radio", { name: THEME_LABELS[preference] }),
        preference,
      ).toHaveAttribute(
        "aria-checked",
        String(preference === "catppuccin-mocha"),
      );
    }
    // The heading is the group's accessible name, not a floating label.
    const labelledBy = group.getAttribute("aria-labelledby");
    expect(labelledBy).not.toBeNull();
    expect(document.getElementById(labelledBy ?? "")?.textContent).toBe("Theme");
  });

  it("names the current theme on the trigger in both modes", () => {
    renderMenu("light");
    expect(
      screen.getByRole("button", { name: "Theme: Light" }),
    ).toBeInTheDocument();
  });
});

describe("ThemeMenu keyboard", () => {
  it("opens with the current theme focused", async () => {
    const user = userEvent.setup();
    renderMenu("dark");

    await openMenu(user);

    expect(screen.getByRole("radio", { name: "Dark" })).toHaveFocus();
  });

  it("moves and selects with the arrow keys, wrapping at the ends", async () => {
    const user = userEvent.setup();
    const { setThemePreference } = renderMenu("dark");

    await openMenu(user);
    expect(screen.getByRole("radio", { name: "Dark" })).toHaveFocus();

    await user.keyboard("{ArrowDown}");
    expect(setThemePreference).toHaveBeenLastCalledWith("oled");
    expect(screen.getByRole("radio", { name: "OLED" })).toHaveFocus();

    // OLED → Dark → Light → System, then a further Up wraps to the last theme.
    await user.keyboard("{ArrowUp}{ArrowUp}{ArrowUp}");
    expect(setThemePreference).toHaveBeenLastCalledWith("system");
    expect(screen.getByRole("radio", { name: "Follow system" })).toHaveFocus();

    await user.keyboard("{ArrowUp}");
    expect(setThemePreference).toHaveBeenLastCalledWith("catppuccin-mocha");
    expect(
      screen.getByRole("radio", { name: "Catppuccin Mocha" }),
    ).toHaveFocus();
  });

  it("jumps to the ends with Home and End", async () => {
    const user = userEvent.setup();
    const { setThemePreference } = renderMenu("dark");

    await openMenu(user);

    await user.keyboard("{End}");
    expect(setThemePreference).toHaveBeenLastCalledWith("catppuccin-mocha");
    expect(
      screen.getByRole("radio", { name: "Catppuccin Mocha" }),
    ).toHaveFocus();

    await user.keyboard("{Home}");
    expect(setThemePreference).toHaveBeenLastCalledWith("system");
    expect(screen.getByRole("radio", { name: "Follow system" })).toHaveFocus();
  });

  it("selects the focused theme with Enter and returns focus to the trigger", async () => {
    const user = userEvent.setup();
    const { setThemePreference, trigger } = renderMenu("dark");

    await openMenu(user);
    await user.keyboard("{ArrowDown}");
    await user.keyboard("{Enter}");

    expect(setThemePreference).toHaveBeenLastCalledWith("oled");
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("selects with Space and closes", async () => {
    const user = userEvent.setup();
    const { setThemePreference, trigger } = renderMenu("dark");

    await openMenu(user);
    await user.keyboard("{ArrowDown} ");

    expect(setThemePreference).toHaveBeenLastCalledWith("oled");
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("closes on Escape and returns focus to the trigger", async () => {
    const user = userEvent.setup();
    const { setThemePreference, trigger } = renderMenu("dark");

    await openMenu(user);
    await user.keyboard("{Escape}");

    expect(setThemePreference).not.toHaveBeenCalled();
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("keeps the theme the arrows chose when Escape closes", async () => {
    // Arrows check as they move (the radio pattern), so the theme on screen
    // when Escape is pressed is the one the user ends up with: Escape closes,
    // it does not revert.
    const user = userEvent.setup();
    const { setThemePreference, trigger } = renderMenu("dark");

    await openMenu(user);
    await user.keyboard("{ArrowDown}{Escape}");

    expect(setThemePreference).toHaveBeenCalledTimes(1);
    expect(setThemePreference).toHaveBeenLastCalledWith("oled");
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
});
