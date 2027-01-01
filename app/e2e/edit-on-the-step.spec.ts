import { expect, test, type Page } from "@playwright/test";
import {
  DESKTOP_WORKFLOW,
  DESKTOP_WORKSPACE,
  installDesktopIpc,
  sidebarWorkflowButton,
} from "./fixtures/desktop";

async function openWorkflow(page: Page): Promise<void> {
  await installDesktopIpc(page, {
    storage: { "apiweave:v1:autoSaveEnabled": "false" },
  });
  await page.goto(
    `/#/${DESKTOP_WORKSPACE.slug}/workflows/${DESKTOP_WORKFLOW.workflowId}`,
    { waitUntil: "domcontentloaded" },
  );
  const entry = sidebarWorkflowButton(page, DESKTOP_WORKFLOW.name);
  await entry.waitFor({ state: "visible", timeout: 30_000 });
  await entry.click();
  await page.waitForSelector(".react-flow__node", { timeout: 30_000 });
  await page
    .locator('.react-flow__node[data-id="request-1"]')
    .waitFor({ state: "visible" });
}

const requestNode = (page: Page) =>
  page.locator('.react-flow__node[data-id="request-1"]');

test.describe("Edit on a step", () => {
  test("selecting a step offers Edit and opens its editor", async ({ page }) => {
    await openWorkflow(page);
    const node = requestNode(page);
    const edit = page.getByRole("button", { name: "Edit Get users" });
    await expect(edit).toHaveCount(0);

    await node.click();
    await expect(edit).toBeVisible();
    await edit.click();

    await expect(page.getByLabel("Node name")).toBeVisible();
  });

  test("Enter on a focused step opens the editor and closing returns focus", async ({
    page,
  }) => {
    await openWorkflow(page);
    const node = requestNode(page);
    await node.focus();
    await page.keyboard.press("Enter");

    await expect(page.getByLabel("Node name")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByLabel("Node name")).not.toBeVisible();
    await expect(node).toBeFocused();
  });

  test("Space on a focused step selects it, and Enter in a field does not open the editor", async ({
    page,
  }) => {
    await openWorkflow(page);
    const node = requestNode(page);
    await node.focus();
    await page.keyboard.press("Space");
    await expect(node).toHaveClass(/selected/);

    await node.getByRole("button", { name: "Show settings here" }).click();
    const field = node.getByLabel("Request URL");
    await field.waitFor({ state: "visible" });
    await field.focus();
    const before = await field.inputValue();
    await field.evaluate((element) => {
      const area = element as HTMLTextAreaElement;
      area.setSelectionRange(area.value.length, area.value.length);
    });
    await page.keyboard.press("Enter");
    await page.keyboard.type("x");

    await expect(field).toHaveValue(`${before}\nx`);
    await expect(page.getByLabel("Node name")).toHaveCount(0);
  });
});
