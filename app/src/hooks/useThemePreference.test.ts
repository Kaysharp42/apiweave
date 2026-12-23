import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  resolveDarkMode,
  resolveTheme,
  useThemePreference,
} from "./useThemePreference";

type ChangeListener = (event: MediaQueryListEvent) => void;

interface FakeColorScheme {
  matches: boolean;
  readonly listeners: Set<ChangeListener>;
}

/** The OS colour scheme, and the handle a test needs to flip it. */
function installColorScheme(startsDark: boolean): FakeColorScheme {
  const fake: FakeColorScheme = {
    matches: startsDark,
    listeners: new Set<ChangeListener>(),
  };
  const mediaQueryList = {
    get matches() {
      return fake.matches;
    },
    media: "(prefers-color-scheme: dark)",
    onchange: null,
    addEventListener: (_type: string, listener: ChangeListener) =>
      fake.listeners.add(listener),
    removeEventListener: (_type: string, listener: ChangeListener) =>
      fake.listeners.delete(listener),
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => true,
  } as unknown as MediaQueryList;
  vi.stubGlobal("matchMedia", () => mediaQueryList);
  return fake;
}

function flipColorScheme(fake: FakeColorScheme, matches: boolean): void {
  fake.matches = matches;
  const event = { matches } as MediaQueryListEvent;
  for (const listener of fake.listeners) listener(event);
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("resolveTheme", () => {
  it("follows the OS only when the preference is system", () => {
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });

  it("keeps every interface theme, whatever the OS says", () => {
    for (const theme of [
      "oled",
      "mono",
      "catppuccin-frappe",
      "catppuccin-macchiato",
      "catppuccin-mocha",
    ] as const) {
      expect(resolveTheme(theme, false)).toBe(theme);
      expect(resolveTheme(theme, true)).toBe(theme);
    }
  });
});

describe("resolveDarkMode", () => {
  it("is dark for every theme except light", () => {
    expect(resolveDarkMode("system", true)).toBe(true);
    expect(resolveDarkMode("system", false)).toBe(false);
    expect(resolveDarkMode("light", true)).toBe(false);
    expect(resolveDarkMode("dark", false)).toBe(true);
    expect(resolveDarkMode("oled", false)).toBe(true);
    expect(resolveDarkMode("catppuccin-mocha", false)).toBe(true);
  });
});

describe("useThemePreference", () => {
  it("defaults to system and resolves from prefers-color-scheme", () => {
    installColorScheme(true);

    const { result } = renderHook(() => useThemePreference());

    expect(result.current.themePreference).toBe("system");
    expect(result.current.theme).toBe("dark");
    expect(result.current.darkMode).toBe(true);
  });

  it("follows the OS live while the preference is system", () => {
    const fake = installColorScheme(false);
    const { result } = renderHook(() => useThemePreference());

    expect(result.current.darkMode).toBe(false);

    act(() => flipColorScheme(fake, true));

    expect(result.current.darkMode).toBe(true);
  });

  it("lets an explicit preference override a dark OS", () => {
    installColorScheme(true);
    localStorage.setItem("apiweave:v1:themePreference", "light");

    const { result } = renderHook(() => useThemePreference());

    expect(result.current.themePreference).toBe("light");
    expect(result.current.darkMode).toBe(false);
  });

  it("stores an override and stops following the OS", () => {
    const fake = installColorScheme(false);
    const { result } = renderHook(() => useThemePreference());

    act(() => result.current.setThemePreference("dark"));

    expect(result.current.darkMode).toBe(true);
    expect(localStorage.getItem("apiweave:v1:themePreference")).toBe("dark");
    expect(localStorage.getItem("themePreference")).toBe("dark");

    act(() => flipColorScheme(fake, true));
    expect(result.current.darkMode).toBe(true);

    act(() => result.current.setThemePreference("light"));
    expect(result.current.darkMode).toBe(false);
  });

  it("stores an interface theme and resolves it through the dark base", () => {
    const fake = installColorScheme(false);
    const { result } = renderHook(() => useThemePreference());

    act(() => result.current.setThemePreference("catppuccin-mocha"));

    expect(result.current.theme).toBe("catppuccin-mocha");
    expect(result.current.darkMode).toBe(true);
    expect(localStorage.getItem("apiweave:v1:themePreference")).toBe(
      "catppuccin-mocha",
    );

    // The OS keeps flipping under it; an explicit theme does not move.
    act(() => flipColorScheme(fake, true));
    expect(result.current.theme).toBe("catppuccin-mocha");
  });

  it("falls back to system when the stored value is not a preference", () => {
    installColorScheme(false);
    localStorage.setItem("apiweave:v1:themePreference", "sepia");

    const { result } = renderHook(() => useThemePreference());

    expect(result.current.themePreference).toBe("system");
    expect(result.current.darkMode).toBe(false);
  });
});
