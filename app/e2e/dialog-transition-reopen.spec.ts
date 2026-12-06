import { expect, test } from "@playwright/test";
import {
  DESKTOP_WORKFLOW,
  DESKTOP_WORKSPACE,
  installDesktopIpc,
  navigateDesktop,
  sidebarWorkflowButton,
} from "./fixtures/desktop";

const RUN = {
  runId: "run-b1-0001",
  workspaceId: DESKTOP_WORKSPACE.workspaceId,
  workflowId: DESKTOP_WORKFLOW.workflowId,
  status: "completed",
  trigger: "manual",
  startedAt: "2026-09-16T10:00:00.000Z",
  completedAt: "2026-09-16T10:00:01.000Z",
  duration: 1000,
  failedNodes: [],
  failedNodeCount: 0,
  nodeCount: 2,
  iteration: null,
  resumeFromRunId: null,
  workflowRev: null,
  createdAt: "2026-09-16T10:00:00.000Z",
  updatedAt: "2026-09-16T10:00:01.000Z",
};

test.beforeEach(async ({ page }) => {
  await installDesktopIpc(page);
  await page.addInitScript((run) => {
    const bridge = window.__APIWEAVE_IPC__;
    const invoke = bridge.invoke;
    bridge.invoke = async (domain, action, payload) => {
      if (domain === "runs" && action === "history") {
        return { ok: true as const, data: { items: [run], nextCursor: null } };
      }
      return invoke(domain, action, payload);
    };
  }, RUN);
  await page.setViewportSize({ width: 1440, height: 900 });
});

test("confirm dialog reopened during its leave transition still has content", async ({
  page,
}) => {
  await navigateDesktop(
    page,
    `/${DESKTOP_WORKSPACE.slug}/workflows/${DESKTOP_WORKFLOW.workflowId}`,
  );

  const workflowButton = sidebarWorkflowButton(page, "Desktop smoke workflow");
  await workflowButton.waitFor({ state: "visible" });
  await workflowButton.click();

  await page.getByRole("button", { name: "Runs", exact: true }).click();
  await page.getByRole("list", { name: "Run history" }).waitFor();
  await expect(
    page.getByRole("button", { name: "Clear history" }),
  ).toBeVisible();

  await page
    .getByRole("button", { name: "More actions for run run-b1-0" })
    .click();
  await page.getByRole("menuitem", { name: "Delete run…" }).click();
  await expect(page.getByRole("heading", { name: "Delete run" })).toBeVisible();

  await page.getByRole("button", { name: "Cancel" }).click();

  // Reopen inside the 150ms leave transition.
  await page.waitForTimeout(80);
  await page.getByRole("button", { name: "Clear history" }).click();

  await expect(
    page.getByRole("heading", { name: "Clear run history" }),
  ).toBeVisible();
  await expect(
    page.getByText("Delete every finished run of this workflow"),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Delete", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel" })).toBeFocused();
});

test("modal reopened during its leave transition still has content", async ({
  page,
}) => {
  await navigateDesktop(
    page,
    `/${DESKTOP_WORKSPACE.slug}/workflows/${DESKTOP_WORKFLOW.workflowId}`,
  );

  const about = page.getByRole("button", { name: /About APIWeave/ });
  await about.waitFor({ state: "visible" });
  await about.click();
  await expect(
    page.getByRole("heading", { name: "About APIWeave" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Copy diagnostics" }),
  ).toBeVisible();

  await page
    .getByRole("button", { name: "Close", exact: true })
    .filter({ hasText: "Close" })
    .click();

  // Reopen inside the 120ms leave transition. Dispatch straight to the
  // trigger so the reopen lands inside the leave, instead of after the
  // actionability check has waited for the closing backdrop to clear.
  await page.waitForTimeout(60);
  await about.dispatchEvent("click");

  await expect(
    page.getByRole("heading", { name: "About APIWeave" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Copy diagnostics" }),
  ).toBeVisible();
});

test("a dialog with no initialFocus puts focus inside itself after a reopen", async ({
  page,
}) => {
  await navigateDesktop(
    page,
    `/${DESKTOP_WORKSPACE.slug}/workflows/${DESKTOP_WORKFLOW.workflowId}`,
  );

  const about = page.getByRole("button", { name: /About APIWeave/ });
  await about.waitFor({ state: "visible" });
  await about.click();
  const aboutHeading = page.getByRole("heading", { name: "About APIWeave" });
  await expect(aboutHeading).toBeVisible();
  const dialog = page.locator('[role="dialog"][aria-modal="true"]').last();

  await page
    .getByRole("button", { name: "Close", exact: true })
    .filter({ hasText: "Close" })
    .click();

  // Reopen inside the 120ms leave transition, straight to the trigger.
  await page.waitForTimeout(60);
  await about.dispatchEvent("click");

  await expect(aboutHeading).toBeVisible();
  await expect
    .poll(() =>
      dialog.evaluate((element) => element.contains(document.activeElement)),
    )
    .toBe(true);
});

test("prompt dialog reopened during its leave transition still has content", async ({
  page,
}) => {
  await navigateDesktop(
    page,
    `/${DESKTOP_WORKSPACE.slug}/workflows/${DESKTOP_WORKFLOW.workflowId}`,
  );

  const row = sidebarWorkflowButton(page, "Desktop smoke workflow");
  await row.waitFor({ state: "visible" });
  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename…" }).click();
  await expect(
    page.getByRole("textbox", { name: "Rename workflow" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Cancel", exact: true }).click();

  // Reopen inside the 150ms leave transition, dispatching straight to the
  // row and the menu item as the modal case does.
  await page.waitForTimeout(40);
  await row.dispatchEvent("contextmenu");
  await page.getByRole("menuitem", { name: "Rename…" }).dispatchEvent("click");

  await expect(
    page.getByRole("heading", { name: "Rename workflow" }),
  ).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "Rename workflow" }),
  ).toBeFocused();
  await expect(
    page.getByRole("button", { name: "Rename", exact: true }),
  ).toBeVisible();
});
