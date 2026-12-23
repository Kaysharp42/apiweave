import { describe, expect, test } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BrowserConfigPanel } from "./BrowserConfigPanel";
import type { BrowserLocator } from "@shared/types/BrowserLocator";

const SAVE_BUTTON: BrowserLocator = { kind: "role", role: "button", name: "Save" };

describe("BrowserConfigPanel", () => {
  test("names the step's toggles by their row titles", () => {
    const workingDataRef = { current: {} as Record<string, unknown> };

    render(
      <BrowserConfigPanel
        initialConfig={{ action: "click", locator: SAVE_BUTTON }}
        workingDataRef={workingDataRef}
        activeTab="step"
      />,
    );

    expect(
      screen.getByRole("switch", { name: "Double-click" }),
    ).not.toBeChecked();
    expect(
      screen.getByRole("switch", { name: "Right-click" }),
    ).not.toBeChecked();
  });

  test("names the failure switch by its row title", () => {
    const workingDataRef = { current: {} as Record<string, unknown> };

    render(
      <BrowserConfigPanel
        initialConfig={{ action: "navigate", url: "{{env.BASE_URL}}" }}
        workingDataRef={workingDataRef}
        activeTab="settings"
      />,
    );

    expect(
      screen.getByRole("switch", { name: "Continue the run if this step fails" }),
    ).not.toBeChecked();
  });

  test("switching a click to a fill keeps the locator and stores the typed value", async () => {
    const user = userEvent.setup();
    const workingDataRef = { current: {} as Record<string, unknown> };

    render(
      <BrowserConfigPanel
        initialConfig={{ action: "click", locator: SAVE_BUTTON }}
        workingDataRef={workingDataRef}
        activeTab="step"
      />,
    );

    // The first combobox is "What this step does"; the click's dialog picker
    // and the locator's own pickers come after it.
    await user.selectOptions(screen.getAllByRole("combobox")[0]!, "fill");

    // The element the click found is still the element the fill types into.
    expect(screen.getByText("page.getByRole('button', { name: 'Save' })")).toBeTruthy();

    await user.type(screen.getByPlaceholderText("{{env.TEST_EMAIL}}"), "jane@example.com");

    expect(workingDataRef.current.config).toEqual({
      action: "fill",
      locator: SAVE_BUTTON,
      value: "jane@example.com",
    });
  });

  test("keeps an ordinary click's target editable", () => {
    const workingDataRef = { current: {} as Record<string, unknown> };

    render(
      <BrowserConfigPanel
        initialConfig={{ action: "click", locator: SAVE_BUTTON }}
        workingDataRef={workingDataRef}
        activeTab="step"
      />,
    );

    expect(screen.getByDisplayValue("Save")).not.toHaveAttribute("readonly");
    expect(screen.queryByText(/Re-record from here/i)).toBeNull();
  });

  test("locks a positioned click's target, guides re-recording and preserves position", async () => {
    const user = userEvent.setup();
    const workingDataRef = { current: {} as Record<string, unknown> };
    const position = { status: "measured" as const, x: 20, y: 50, width: 300, height: 150 };

    render(
      <BrowserConfigPanel
        initialConfig={{ action: "click", locator: SAVE_BUTTON, position }}
        workingDataRef={workingDataRef}
        activeTab="step"
      />,
    );

    expect(screen.queryByDisplayValue("Save")).toBeNull();
    expect(screen.getByText("page.getByRole('button', { name: 'Save' })")).toBeTruthy();
    const guidance = screen.getByRole("note");
    expect(guidance).toHaveTextContent("offset 20, 50");
    expect(guidance).toHaveTextContent("300 × 150 px padding box");
    expect(guidance).toHaveTextContent(/Re-record from here/i);

    await user.click(screen.getByRole("switch", { name: "Double-click" }));

    expect(workingDataRef.current.config).toEqual({
      action: "click",
      locator: SAVE_BUTTON,
      clickCount: 2,
      position,
    });
  });

  test("shows an unmeasured click as blocked with re-record guidance", () => {
    const workingDataRef = { current: {} as Record<string, unknown> };
    const position = { status: "unmeasured" as const, x: 20, y: 50, reason: "zoomed" as const };

    render(
      <BrowserConfigPanel
        initialConfig={{ action: "click", locator: SAVE_BUTTON, position }}
        workingDataRef={workingDataRef}
        activeTab="step"
      />,
    );

    expect(screen.queryByDisplayValue("Save")).toBeNull();
    expect(screen.getByText("page.getByRole('button', { name: 'Save' })")).toBeTruthy();
    const guidance = screen.getByRole("note");
    expect(guidance).toHaveTextContent(/unmeasured \(zoomed\)/i);
    expect(guidance).toHaveTextContent(/blocked/i);
    expect(guidance).toHaveTextContent(/Re-record from here/i);
  });

  test("restores the original target when switching back to a positioned click", async () => {
    const user = userEvent.setup();
    const workingDataRef = { current: {} as Record<string, unknown> };
    const position = { status: "measured" as const, x: 20, y: 50, width: 300, height: 150 };

    render(
      <BrowserConfigPanel
        initialConfig={{ action: "click", locator: SAVE_BUTTON, position }}
        workingDataRef={workingDataRef}
        activeTab="step"
      />,
    );

    await user.selectOptions(screen.getAllByRole("combobox")[0]!, "fill");
    const nameInput = screen.getByDisplayValue("Save");
    await user.clear(nameInput);
    await user.type(nameInput, "Cancel");
    expect(workingDataRef.current.config).toMatchObject({
      action: "fill",
      locator: { kind: "role", role: "button", name: "Cancel" },
    });

    await user.selectOptions(screen.getAllByRole("combobox")[0]!, "click");

    expect(workingDataRef.current.config).toEqual({
      action: "click",
      locator: SAVE_BUTTON,
      position,
    });
    expect(screen.getByText("page.getByRole('button', { name: 'Save' })")).toBeTruthy();
    expect(screen.queryByDisplayValue("Save")).toBeNull();
  });
});
