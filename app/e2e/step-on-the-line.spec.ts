import { expect, test, type Page } from "@playwright/test";
import { DESKTOP_WORKFLOW, DESKTOP_WORKSPACE, installDesktopIpc } from "./fixtures/desktop";

/**
 * A new step goes on the line: connected, with room for it, in one undo step.
 * Autosave is off, so the static IPC mock cannot put the old graph back.
 */

const step = (nodeId: string, type: string, x: number, config: object = {}) => ({
  nodeId,
  type,
  label: nodeId,
  position: { x, y: 140 },
  config,
});
const line = (source: string, target: string) => ({ edgeId: `${source}-${target}`, source, target });

const NEW_WORKFLOW = {
  ...DESKTOP_WORKFLOW,
  workflowId: "wf-new",
  name: "New flow",
  nodes: [step("start-1", "start", 100), step("end-1", "end", 500)],
  edges: [line("start-1", "end-1")],
};

const FIVE_STEPS = {
  ...DESKTOP_WORKFLOW,
  workflowId: "wf-five",
  name: "Five steps",
  nodes: [
    step("start-1", "start", 0),
    step("one", "delay", 270, { duration: 1 }),
    step("two", "delay", 560, { duration: 1 }),
    step("three", "delay", 850, { duration: 1 }),
    step("end-1", "end", 1140),
  ],
  edges: [line("start-1", "one"), line("one", "two"), line("two", "three"), line("three", "end-1")],
};

async function openCanvas(page: Page, workflow: typeof NEW_WORKFLOW, storage: Record<string, string> = {}) {
  await installDesktopIpc(page, {
    workflow,
    storage: { "apiweave:v1:autoSaveEnabled": "false", ...storage },
  });
  await page.goto(`/#/${DESKTOP_WORKSPACE.slug}/workflows/${workflow.workflowId}`, {
    waitUntil: "domcontentloaded",
  });
  const entry = page.getByRole("button", { name: new RegExp(workflow.name) }).first();
  await entry.waitFor({ state: "visible", timeout: 30_000 });
  await entry.click();
  await page.waitForSelector(".react-flow__node", { timeout: 30_000 });
}

const steps = (page: Page) => page.locator(".react-flow__node");
const lines = (page: Page) => page.locator(".react-flow__edge");
const plus = (page: Page) => page.getByRole("button", { name: "Add a step here" });

/** Where every step is drawn, and whether any lies on another. */
async function drawn(page: Page) {
  const boxes = await steps(page).evaluateAll((elements) =>
    elements.map((element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return { id: element.getAttribute("data-id")!, x, y, width, height };
    }),
  );
  const covered = boxes.some((a, i) =>
    boxes
      .slice(i + 1)
      .some((b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height),
  );
  return { covered, order: boxes.sort((a, b) => a.x - b.x).map((box) => box.id) };
}

test.describe("a step on the line", () => {
  test("a click in Add nodes puts the first step between Start and End", async ({ page }) => {
    await openCanvas(page, NEW_WORKFLOW);
    // The only line of a new workflow shows its plus without being pointed at,
    // in the middle of the line, and delete only once the pointer is there.
    await expect(plus(page).locator("..")).toHaveCSS("opacity", "1");
    const remove = page.getByRole("button", { name: "Delete edge" });
    await expect(remove.locator("..")).toHaveCSS("opacity", "0");
    const [start, end, key] = await Promise.all(
      [
        page.locator('.react-flow__node[data-id="start-1"]'),
        page.locator('.react-flow__node[data-id="end-1"]'),
        plus(page),
      ].map(async (part) => (await part.boundingBox())!),
    );
    expect(key!.x + key!.width / 2).toBeCloseTo((start!.x + start!.width + end!.x) / 2, 0);
    await plus(page).hover();
    await expect(remove.locator("..")).toHaveCSS("opacity", "1");
    await expect(page.getByText("Add your first step")).toBeVisible();
    const endAt = await page.locator('.react-flow__node[data-id="end-1"]').getAttribute("style");

    await page.getByRole("button", { name: "Add nodes" }).click();
    await page.getByRole("menuitem", { name: /GET request/ }).click();

    await expect(page.getByRole("dialog").getByRole("heading", { name: "Edit GET request" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await expect(steps(page)).toHaveCount(3);
    await expect(lines(page)).toHaveCount(2);
    const { covered, order } = await drawn(page);
    expect(covered).toBe(false);
    expect(order).toEqual(["start-1", expect.stringContaining("http-request"), "end-1"]);

    // One step back is the whole of it: the step, its two lines, and End's move.
    const undo = page.getByRole("button", { name: "Undo", exact: true });
    await expect(undo).toBeEnabled();
    // Longer than the history waits before it records, so a second entry would be in by now.
    await page.waitForTimeout(700);
    await page.keyboard.press("Control+z");
    await expect(steps(page)).toHaveCount(2);
    await expect(lines(page)).toHaveCount(1);
    await expect(undo).toBeDisabled();
    expect(await page.locator('.react-flow__node[data-id="end-1"]').getAttribute("style")).toBe(endAt);
  });

  test("the plus on a line adds a step with the keyboard", async ({ page }) => {
    await openCanvas(page, FIVE_STEPS);
    const second = page.locator('button[aria-label="Add a step here"][data-edge-id="one-two"]');

    for (let press = 0; press < 80; press += 1) {
      await page.keyboard.press("Tab");
      if (await second.evaluate((button) => button === document.activeElement)) break;
    }
    await expect(second).toBeFocused();
    await expect(second.locator("..")).toHaveCSS("opacity", "1");
    await page.keyboard.press("Enter");

    const menu = page.getByRole("menu", { name: "Add a step on this line" });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "End", exact: true })).toHaveCount(0);
    await page.keyboard.type("assert");
    await page.keyboard.press("Enter");

    await expect(page.getByRole("dialog").getByRole("heading", { name: "Edit Assertion" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await expect(steps(page)).toHaveCount(6);
    await expect(lines(page)).toHaveCount(5);
    const { covered, order } = await drawn(page);
    expect(covered).toBe(false);
    expect(order).toEqual(["start-1", "one", expect.stringContaining("assertion"), "two", "three", "end-1"]);
    await expect(page.locator('.react-flow__node[data-id^="assertion"]')).toBeFocused();
  });

  for (const size of [
    { width: 1440, height: 900 },
    { width: 1024, height: 700 },
  ]) {
    test(`the list stays inside a ${size.width} x ${size.height} window`, async ({ page }) => {
      await page.setViewportSize(size);
      await openCanvas(page, NEW_WORKFLOW);
      const menu = page.getByRole("menu");
      const inside = async () => {
        // Polled: the box is a little smaller while the menu grows in.
        await expect(menu).toHaveCSS("opacity", "1");
        await expect.poll(async () => menu.evaluate((element) => element.getAnimations().length)).toBe(0);
        const box = (await menu.boundingBox())!;
        expect(box.y).toBeGreaterThanOrEqual(8);
        expect(box.y + box.height).toBeLessThanOrEqual(size.height - 8);
        return box;
      };

      const key = (await plus(page).boundingBox())!;
      await plus(page).click();
      const box = await inside();
      // It covers neither side of the key it came from.
      expect(box.y + box.height <= key.y - 3 || box.y >= key.y + key.height + 3).toBe(true);
      const last = menu.getByRole("menuitem").last();
      await last.scrollIntoViewIfNeeded();
      await expect(last).toBeInViewport({ ratio: 1 });
      await page.keyboard.press("Escape");

      await page.locator(".react-flow__pane").click({ button: "right", position: { x: 300, y: size.height - 200 } });
      await inside();
    });
  }

  test("a locked camera does not move for a new step", async ({ page }) => {
    await openCanvas(page, NEW_WORKFLOW, {
      "apiweave:v1:canvasPrefs": JSON.stringify({ state: { locked: true }, version: 0 }),
    });
    // With no plus, the hint does not point at one.
    await expect(page.getByText("Nothing here yet")).toBeVisible();
    const view = await page.locator(".react-flow__viewport").getAttribute("style");

    await page.getByRole("button", { name: "Add nodes" }).click();
    await page.getByRole("menuitem", { name: /GET request/ }).click();
    await expect(page.getByRole("dialog").getByRole("heading", { name: "Edit GET request" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await expect(steps(page)).toHaveCount(3);
    expect(await page.locator(".react-flow__viewport").getAttribute("style")).toBe(view);
  });

  test("a locked canvas offers no plus", async ({ page }) => {
    await openCanvas(page, FIVE_STEPS, {
      "apiweave:v1:canvasPrefs": JSON.stringify({ state: { locked: true }, version: 0 }),
    });

    await expect(page.getByRole("button", { name: "Delete edge" })).toHaveCount(4);
    await expect(plus(page)).toHaveCount(0);
  });
});
