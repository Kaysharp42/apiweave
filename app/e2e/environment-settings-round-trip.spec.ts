import { expect, test } from "@playwright/test";
import {
  DESKTOP_WORKFLOW,
  DESKTOP_WORKSPACE,
  captureEvidence,
  installDesktopIpc,
  navigateDesktop,
  sidebarWorkflowButton,
} from "./fixtures/desktop";

const ENVIRONMENTS = Array.from({ length: 14 }, (_, index) => ({
  environmentId: `env-${index}`,
  workspaceId: DESKTOP_WORKSPACE.workspaceId,
  scopeType: "workspace",
  scopeId: DESKTOP_WORKSPACE.workspaceId,
  name: `Environment ${index}`,
  description: null,
  variables: {},
  isDefault: index === 0,
  baseEnvironmentId: null,
  rev: 0,
  createdAt: "2026-07-20T00:00:00.000Z",
  updatedAt: "2026-07-20T00:00:00.000Z",
}));

test("the environment picker opens its settings, which lead back to the workflow", async ({ page }) => {
  await installDesktopIpc(page, { environments: ENVIRONMENTS });
  await navigateDesktop(page, `/personal/${DESKTOP_WORKSPACE.slug}/workflows`);
  await sidebarWorkflowButton(page, DESKTOP_WORKFLOW.name).first().click();
  await page.waitForSelector(".react-flow__node");

  await page.getByRole("button", { name: /^Environment: / }).click();
  // Pinned: in view though the list is longer than its box and not scrolled.
  const settings = page.getByRole("option", { name: "Environment settings" });
  await expect(settings).toBeInViewport({ ratio: 1 });
  await captureEvidence(page, "environment-picker-settings.png");
  await settings.click();

  await expect(page.getByRole("heading", { name: "Environments", level: 1 })).toBeVisible();
  const back = page.getByRole("button", { name: `Back to ${DESKTOP_WORKFLOW.name}` });
  await expect(back).toBeVisible();
  await captureEvidence(page, "environment-settings-back.png");
  await back.click();

  await expect(page.getByRole("heading", { name: "Environments", level: 1 })).toHaveCount(0);
  await expect(page.locator(".react-flow__node").first()).toBeVisible();
});
