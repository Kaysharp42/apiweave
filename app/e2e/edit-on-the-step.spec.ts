import { expect, test, type Page } from "@playwright/test";
import {
  DESKTOP_WORKFLOW,
  DESKTOP_WORKSPACE,
  installDesktopIpc,
  sidebarWorkflowButton,
} from "./fixtures/desktop";

async function openWorkflow(page: Page, workflow: unknown = DESKTOP_WORKFLOW): Promise<void> {
  await installDesktopIpc(page, {
    workflow,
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
    const edit = page.getByRole("button", { name: "Edit Get users in the full editor" });
    await expect(edit).toHaveCount(0);

    await node.click();
    await expect(edit).toBeVisible();
    await edit.click();

    await expect(page.getByLabel("Node name")).toBeVisible();
  });

  test("a narrow step keeps its size when it is selected, and only one step offers Edit", async ({
    page,
  }) => {
    const [start] = DESKTOP_WORKFLOW.nodes;
    await openWorkflow(page, {
      ...DESKTOP_WORKFLOW,
      nodes: [
        start,
        {
          nodeId: "request-1",
          type: "delay",
          label: "Wait",
          position: { x: 320, y: 140 },
          config: { duration: 100 },
        },
      ],
    });
    const step = page.locator('.react-flow__node[data-id="request-1"]');
    const edit = page.getByRole("button", { name: /in the full editor$/ });
    const width = () => step.evaluate((element) => (element as HTMLElement).offsetWidth);
    const before = await width();

    await step.click({ position: { x: 20, y: 60 } });
    await expect(edit).toHaveText("Edit");
    expect(await width()).toBe(before);

    // Start has no editor.
    await page.locator('.react-flow__node[data-id="start-1"]').click({ position: { x: 20, y: 60 } });
    await expect(step).not.toHaveClass(/selected/);
    await expect(edit).toHaveCount(0);

    await step.click({ position: { x: 20, y: 60 }, modifiers: ["ControlOrMeta"] });
    await expect(page.locator(".react-flow__node.selected")).toHaveCount(2);
    await expect(edit).toHaveCount(0);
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

  test("at 1024 x 700 the arrow brings a clipped step into view", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1024, height: 700 });
    await openWorkflow(page);
    // Pan the canvas until the step is near the bottom edge, then open it:
    // its address field would sit below the window without the reveal.
    await page.mouse.move(500, 250);
    await page.mouse.down({ button: "middle" });
    await page.mouse.move(500, 600, { steps: 6 });
    await page.mouse.up({ button: "middle" });

    const node = requestNode(page);
    await node.getByRole("button", { name: "Show settings here" }).click();
    const field = node.getByLabel("Request URL");
    await expect
      .poll(async () => {
        const box = await field.boundingBox();
        return box !== null && box.y >= 0 && box.y + box.height <= 700;
      })
      .toBe(true);

    const transform = () =>
      page
        .locator(".react-flow__viewport")
        .evaluate((element) => (element as HTMLElement).style.transform);
    const moved = await transform();
    await node.getByRole("button", { name: "Hide settings here" }).click();
    await node.getByRole("button", { name: "Show settings here" }).click();
    await expect
      .poll(async () => {
        const box = await field.boundingBox();
        return box !== null && box.y >= 0 && box.y + box.height <= 700;
      })
      .toBe(true);
    expect(await transform()).toBe(moved);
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
