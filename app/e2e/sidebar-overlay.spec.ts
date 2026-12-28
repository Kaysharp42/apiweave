import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  DESKTOP_WORKFLOW,
  installDesktopIpc,
  navigateDesktop,
  sidebarWorkflowButton,
} from "./fixtures/desktop";

/** The sidebar landmark, in the flow and as the overlay. */
const sidebar = (page: Page) =>
  page.getByRole("complementary", { name: "Sidebar" });

/** The overlay drawer. It takes its name from the sidebar's `<aside>`. */
const overlay = (page: Page) =>
  page.getByRole("dialog", { name: "Sidebar" });

async function focusedInside(page: Page, locator: Locator): Promise<boolean> {
  return locator.evaluate(
    (element) => element.contains(document.activeElement),
  );
}

/** Load the shell at a width, with the sidebar's data in place. */
async function openShell(page: Page, width: number): Promise<void> {
  await page.setViewportSize({ width, height: 760 });
  await installDesktopIpc(page);
  await navigateDesktop(page, "/personal/workflows");
  await expect(page.getByRole("button", { name: "Workflows" }).first()).toBeVisible();
  await expect(sidebar(page)).toBeVisible();
}

/** Tab this many times, failing the moment focus leaves the overlay. */
async function expectTabStaysInside(
  page: Page,
  dialog: Locator,
  presses: number,
): Promise<void> {
  for (let index = 0; index < presses; index += 1) {
    await page.keyboard.press("Tab");
    expect(await focusedInside(page, dialog)).toBe(true);
  }
}

test.describe("sidebar overlay", () => {
  test("the docked sidebar is not a dialog and Tab leaves it", async ({
    page,
  }) => {
    await openShell(page, 1280);
    await expect(overlay(page)).toHaveCount(0);

    await page.getByRole("button", { name: "Workflows" }).first().focus();
    let leftSidebar = false;
    for (let index = 0; index < 40; index += 1) {
      await page.keyboard.press("Tab");
      const inside = await sidebar(page).evaluate((element) =>
        element.contains(document.activeElement),
      );
      if (!inside) {
        leftSidebar = true;
        break;
      }
    }
    expect(leftSidebar).toBe(true);
  });

  test("a rail section opens one dialog, traps Tab, and Escape returns focus", async ({
    page,
  }) => {
    await openShell(page, 1280);
    await page.getByRole("button", { name: "Collapse navigation" }).click();
    await expect(sidebar(page)).toHaveAttribute("data-collapsed", "true");
    await expect(overlay(page)).toHaveCount(0);

    // A section click in the rail reveals the list as the temporary overlay
    // without spending the user's rail preference.
    const projects = page.getByRole("button", { name: "Projects" }).first();
    await projects.focus();
    await page.keyboard.press("Enter");

    await expect(overlay(page)).toHaveCount(1);
    await expect(sidebar(page)).toHaveAttribute("data-collapsed", "false");
    expect(await focusedInside(page, overlay(page))).toBe(true);
    await expectTabStaysInside(page, overlay(page), 25);

    await page.keyboard.press("Escape");

    await expect(overlay(page)).toHaveCount(0);
    await expect(sidebar(page)).toHaveAttribute("data-collapsed", "true");
    await expect(projects).toBeFocused();
  });

  test("resting the pointer on the rail shows the list until it leaves", async ({
    page,
  }) => {
    await openShell(page, 1280);
    await page.getByRole("button", { name: "Collapse navigation" }).click();
    const main = page.locator("#main-content");
    const isRail = (rail: boolean) =>
      expect(sidebar(page)).toHaveAttribute("data-collapsed", String(rail));
    await isRail(true);
    await expect.poll(async () => (await main.boundingBox())?.x).toBe(68);

    // The pointer that collapsed it still rests on it: that is no new visit.
    await page.waitForTimeout(400);
    await isRail(true);
    // The footer's buttons would move from under the pointer.
    await page.mouse.move(700, 400);
    await page.getByRole("button", { name: "Tutorials" }).hover();
    await page.waitForTimeout(400);
    await isRail(true);

    await page.mouse.move(700, 400);
    await page.mouse.move(34, 400);
    await isRail(false);
    await expect(sidebarWorkflowButton(page, DESKTOP_WORKFLOW.name)).toBeVisible();
    await expect(overlay(page)).toHaveCount(0);
    expect((await main.boundingBox())?.x).toBe(68);

    // A row's menu reaches outside the sidebar, and so may the pointer.
    await sidebarWorkflowButton(page, DESKTOP_WORKFLOW.name).click({ button: "right" });
    await expect(page.getByRole("menu")).toBeVisible();
    await page.mouse.move(700, 400);
    await page.waitForTimeout(400);
    await isRail(false);
    await page.keyboard.press("Escape");
    await page.mouse.move(710, 400);
    await isRail(true);

    await page.mouse.move(34, 400);
    await page.getByRole("button", { name: "Keep open" }).click();
    await page.mouse.move(700, 400);
    await page.waitForTimeout(400);
    await isRail(false);
    await expect.poll(async () => (await main.boundingBox())?.x).toBe(248);
  });

  test("the narrow toggle and Ctrl+B both open the overlay, Escape closes it and returns focus", async ({
    page,
  }) => {
    await openShell(page, 800);

    const toggle = page.getByRole("button", { name: "Toggle sidebar" });
    await toggle.click();

    await expect(overlay(page)).toHaveCount(1);
    expect(await focusedInside(page, overlay(page))).toBe(true);
    await expectTabStaysInside(page, overlay(page), 25);

    await page.keyboard.press("Escape");
    await expect(overlay(page)).toHaveCount(0);
    await expect(toggle).toBeFocused();

    await page.keyboard.press("Control+b");
    await expect(overlay(page)).toHaveCount(1);
    expect(await focusedInside(page, overlay(page))).toBe(true);

    await page.keyboard.press("Escape");
    await expect(overlay(page)).toHaveCount(0);
  });

  test("Ctrl+B opens the overlay on a Settings page, where the canvas is covered", async ({
    page,
  }) => {
    // The canvas stands its shortcuts down on a page route; the sidebar
    // shortcut is a shell one and has to keep working there.
    await page.setViewportSize({ width: 900, height: 760 });
    await installDesktopIpc(page);
    await navigateDesktop(page, "/personal/personal/settings/canvas");
    const heading = page.getByRole("heading", { level: 1 });
    await expect(heading).toBeVisible();
    await expect(overlay(page)).toHaveCount(0);

    // Put focus on the page rather than in a field, which would swallow Ctrl+B.
    await heading.click();
    await page.keyboard.press("Control+b");

    await expect(overlay(page)).toHaveCount(1);
    expect(await focusedInside(page, overlay(page))).toBe(true);

    await page.keyboard.press("Escape");
    await expect(overlay(page)).toHaveCount(0);
  });

  test("a row context menu inside the overlay closes alone on Escape", async ({
    page,
  }) => {
    await openShell(page, 800);
    await page.getByRole("button", { name: "Toggle sidebar" }).click();
    await expect(overlay(page)).toHaveCount(1);

    const row = sidebarWorkflowButton(page, DESKTOP_WORKFLOW.name);
    await row.focus();
    await page.keyboard.press("Shift+F10");
    await expect(page.getByRole("menu")).toHaveCount(1);
    // The menu takes focus a frame after it mounts. Until then focus is still on
    // the row, inside the overlay, so Escape is the overlay's key, not the menu's.
    await expect(page.getByRole("menuitem").first()).toBeFocused();

    await page.keyboard.press("Escape");

    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(overlay(page)).toHaveCount(1);
  });

  test("a New workflow prompt inside the overlay closes alone on Escape", async ({
    page,
  }) => {
    await openShell(page, 800);
    await page.getByRole("button", { name: "Toggle sidebar" }).click();
    await expect(overlay(page)).toHaveCount(1);

    await overlay(page).getByRole("button", { name: "New workflow" }).click();
    const prompt = page.getByRole("dialog", { name: "New workflow" });
    // The dialog's own box is the positioning wrapper; its panel is the visible
    // part, so assert on the field rather than on the wrapper's visibility.
    await expect(prompt.getByRole("textbox", { name: "New workflow" })).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(2);

    await page.keyboard.press("Escape");

    await expect(prompt).toHaveCount(0);
    await expect(overlay(page)).toHaveCount(1);
    // Focus goes back to the prompt's trigger once its leave transition ends;
    // the overlay's own Escape handler needs focus inside it to hear the key.
    await expect(
      overlay(page).getByRole("button", { name: "New workflow" }),
    ).toBeFocused();

    await page.keyboard.press("Escape");
    await expect(overlay(page)).toHaveCount(0);
  });
});
