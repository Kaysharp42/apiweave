import { expect, test, type Page } from "@playwright/test";
import { installDesktopIpc, navigateDesktop } from "./fixtures/desktop";

/**
 * A page that fails says so on its own surface. The canvas stays mounted beneath every page, and
 * would paint over a message that took that surface's place.
 */
const PAGE_MODULE = /\/src\/pages\/WorkspaceEnvironmentsPage\./;
const PATH = "/personal/personal/settings/environments";

const failure = (page: Page) => page.getByRole("alert").filter({ hasText: "Something went wrong" });

test.beforeEach(async ({ page }) => {
  await installDesktopIpc(page);
  await page.route(PAGE_MODULE, (route) => route.abort());
});

// Beside the sidebar, and in the narrow layout, which builds the content area its own way.
for (const [width, height] of [[1280, 720], [375, 667]] as const) {
  test(`a page that does not load can be reloaded at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await navigateDesktop(page, PATH);

    const reload = failure(page).getByRole("button", { name: "Reload" });
    await expect(reload).toBeVisible();
    await expect(failure(page).getByRole("button", { name: "Try again" })).toHaveCount(0);
    await page.unroute(PAGE_MODULE);
    // A click fails when something else would take it.
    await reload.click();
    await expect(page.getByRole("heading", { name: "Environments", level: 1 })).toBeVisible();
  });
}

test("a page that failed does not stand in the way of the next one", async ({ page }) => {
  await navigateDesktop(page, PATH);
  await expect(failure(page)).toBeAttached();

  await page.getByRole("button", { name: /Theme for the whole app/ }).click();

  await expect(page.getByRole("heading", { name: "Appearance", level: 1 })).toBeVisible();
  await expect(failure(page)).toHaveCount(0);
});
