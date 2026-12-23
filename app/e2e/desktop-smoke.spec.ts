import { expect, test } from "@playwright/test";
import {
  DESKTOP_WORKFLOW,
  installDesktopIpc,
  navigateDesktop,
  sidebarWorkflowButton,
} from "./fixtures/desktop";

test.describe("desktop renderer smoke", () => {
  test.beforeEach(async ({ page }) => {
    await installDesktopIpc(page);
  });

  test("boots through the IPC bridge into the personal workspace's Home", async ({
    page,
  }) => {
    await navigateDesktop(page, "/app");

    await expect(page).toHaveURL(/#\/personal\/home$/);
    await expect(
      page.getByRole("heading", { name: "Nothing has run yet" }),
    ).toBeVisible();
    await expect(
      sidebarWorkflowButton(page, DESKTOP_WORKFLOW.name),
    ).toBeVisible();
    const main = page.getByRole("main");
    await expect(main.getByRole("button", { name: "New workflow" })).toBeVisible();
    await expect(main.getByRole("button", { name: "Start tutorial" })).toBeVisible();
    await expect(main.getByRole("button", { name: /Open from git/ })).toBeVisible();
    await expect(main.getByText("Shortcuts", { exact: true })).toBeVisible();
  });

  test("opens a canonical workflow on the ReactFlow canvas", async ({ page }) => {
    await navigateDesktop(page, "/personal/workflows");
    await expect(page).toHaveURL(/#\/personal\/personal\/home$/);

    await sidebarWorkflowButton(page, DESKTOP_WORKFLOW.name).click();

    const canvas = page.getByRole("main", { name: "Workflow canvas" });
    await expect(canvas.locator(".react-flow__node")).toHaveCount(2);
    await expect(canvas.getByText("Get users", { exact: true })).toBeVisible();
  });

  test("renders the compact shell at a narrow viewport", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await navigateDesktop(page, "/personal/workflows");

    // There is no top bar any more: the sidebar is always mounted as a 68px
    // rail, and its section list opens as a drawer from the rail's "Toggle
    // sidebar" button.
    await expect(
      page.getByRole("navigation", { name: "Main navigation" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Toggle sidebar" }),
    ).toBeVisible();
    await expect(page.locator("body")).not.toBeEmpty();
  });

  test("shows a safe not-found page for unknown desktop routes", async ({
    page,
  }) => {
    await navigateDesktop(page, "/missing-route");

    await expect(
      page.getByRole("heading", { name: "Not found" }),
    ).toBeVisible();
    await expect(page.locator("body")).not.toContainText(
      "local@apiweave.desktop",
    );
  });
});
