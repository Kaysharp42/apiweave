import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import {
  DESKTOP_WORKFLOW,
  DESKTOP_WORKSPACE,
  installDesktopIpc,
  navigateDesktop,
} from "./fixtures/desktop";

/**
 * Shell follow-up regressions that needed a real browser.
 *
 * - the sidebar body stays mounted and keeps its scroll across a collapse, a
 *   Ctrl+B overlay and the focus return from that overlay;
 * - the tutorial companion and the toaster clear the status bar and the
 *   run-follow pill at the 800px Electron minimum and at 1440px;
 * - a ContextMenu returns focus to the row that opened it;
 * - the canvas node menu's search field wears the canvas focus ring.
 *
 * Screenshots land in `$AW_EVIDENCE_DIR` (default
 * `.omo/evidence/shell-regressions`).
 */

const SHOTS = process.env.AW_EVIDENCE_DIR ?? ".omo/evidence/shell-regressions";
mkdirSync(SHOTS, { recursive: true });

const WORKSPACE_PATH = "/personal/personal/workflows";
const LIBRARY_PATH = "/personal/personal/tutorials";

interface IpcBridge {
  invoke: (
    domain: string,
    action: string,
    payload: unknown,
  ) => Promise<{ ok: boolean; data?: unknown; error?: unknown }>;
  onRunProgress?: (
    runId: string,
    callback: (event: unknown) => void,
  ) => () => void;
}

declare global {
  interface Window {
    __EMIT_RUN__?: (event: unknown) => void;
  }
}

interface ShellIpcOptions {
  /** Overrides `workflows.list`, e.g. a long list for the scroll test. */
  readonly workflows?: readonly unknown[];
  /** Serves a run that never finishes, so the follow pill stays on screen. */
  readonly runningRun?: boolean;
}

async function installShellIpc(
  page: Page,
  options: ShellIpcOptions = {},
): Promise<void> {
  await installDesktopIpc(page);
  await page.addInitScript(
    ({ workflows, runningRun, workspace, workflow }) => {
      const bridge = (
        window as unknown as { __APIWEAVE_IPC__: IpcBridge }
      ).__APIWEAVE_IPC__;
      const baseInvoke = bridge.invoke.bind(bridge);
      const ok = (data: unknown) => ({ ok: true as const, data });
      let listener: ((event: unknown) => void) | null = null;
      const toItem = (w: { readonly [key: string]: unknown }) => ({
        workflowId: w.workflowId,
        workspaceId: w.workspaceId,
        name: w.name,
        description: w.description ?? null,
        collectionId: w.collectionId ?? null,
        selectedEnvironmentId: w.selectedEnvironmentId ?? null,
        rev: w.rev ?? 0,
        nodeCount: Array.isArray(w.nodes) ? w.nodes.length : 0,
        callTargetIds: Array.isArray(w.nodes)
          ? w.nodes.flatMap((node) => {
              if (typeof node !== "object" || node === null) return [];
              const n = node as {
                type?: unknown;
                config?: { targetWorkflowId?: unknown };
              };
              return n.type === "workflow" &&
                typeof n.config?.targetWorkflowId === "string"
                ? [n.config.targetWorkflowId]
                : [];
            })
        : [],
      });

      // Answered here, keyed `domain.action`; everything else reaches the real bridge.
      const answers: Record<string, () => { ok: true; data: unknown }> = {};
      if (workflows !== null) {
        answers["workflows.list"] = () =>
          ok({ items: workflows, total: workflows.length });
        answers["workflows.listItems"] = () =>
          ok({ items: workflows.map((w) => toItem(w as { readonly [key: string]: unknown })), total: workflows.length });
      }
      if (runningRun) {
        answers["runs.checkInputs"] = () =>
          ok({
            workspaceId: workspace.workspaceId,
            workflowId: workflow.workflowId,
            workflowName: workflow.name,
            environment: null,
            missing: [],
          });
        answers["runs.create"] = () => ok({ runId: "run-l4", iteration: null });
        answers["runs.cancel"] = () => ok(null);
      }

      bridge.invoke = async (domain, action, payload) => {
        const answer = answers[`${domain}.${action}`];
        return answer ? answer() : baseInvoke(domain, action, payload);
      };

      bridge.onRunProgress = (_runId, callback) => {
        listener = callback;
        return () => {
          if (listener === callback) listener = null;
        };
      };
      window.__EMIT_RUN__ = (event) => listener?.(event);
    },
    {
      workflows: options.workflows ?? null,
      runningRun: options.runningRun === true,
      workspace: DESKTOP_WORKSPACE,
      workflow: DESKTOP_WORKFLOW,
    },
  );
}

function workflows(count: number): unknown[] {
  return Array.from({ length: count }, (_, index) => ({
    ...DESKTOP_WORKFLOW,
    workflowId: `workflow-${index + 1}`,
    name: `Workflow ${String(index + 1).padStart(2, "0")}`,
  }));
}

async function openWorkflowTab(page: Page): Promise<void> {
  await navigateDesktop(page, WORKSPACE_PATH);
  const entry = page
    .getByRole("button", { name: new RegExp(DESKTOP_WORKFLOW.name) })
    .first();
  await entry.waitFor({ state: "visible", timeout: 30_000 });
  await entry.click();
  await page.waitForSelector(".react-flow__node", { timeout: 30_000 });
}

/** The workflow list's scroll region, wherever the shell currently puts it. */
async function sidebarScrollTop(page: Page): Promise<number> {
  return page.evaluate(() => {
    const row = [...document.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Workflow 30"),
    );
    const scroller = row?.closest<HTMLElement>(".overflow-y-auto");
    if (!scroller) throw new Error("workflow scroll panel not found");
    return scroller.scrollTop;
  });
}

async function scrollSidebar(page: Page, top: number): Promise<void> {
  await page.evaluate((nextTop) => {
    const row = [...document.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Workflow 30"),
    );
    const scroller = row?.closest<HTMLElement>(".overflow-y-auto");
    if (!scroller) throw new Error("workflow scroll panel not found");
    scroller.scrollTop = nextTop;
  }, top);
}

function overlaps(
  first: { x: number; y: number; width: number; height: number },
  second: { x: number; y: number; width: number; height: number },
): boolean {
  return !(
    first.x + first.width <= second.x ||
    second.x + second.width <= first.x ||
    first.y + first.height <= second.y ||
    second.y + second.height <= first.y
  );
}

async function box(
  page: Page,
  selector: ReturnType<Page["locator"]>,
): Promise<{ x: number; y: number; width: number; height: number }> {
  const value = await selector.boundingBox();
  if (value === null) throw new Error("element has no box");
  return value;
}

test.describe("sidebar state", () => {
  test("keeps its scroll across a collapse and the Ctrl+B overlay", async ({
    page,
  }) => {
    await installShellIpc(page, { workflows: workflows(30) });
    await page.setViewportSize({ width: 1440, height: 900 });
    await navigateDesktop(page, WORKSPACE_PATH);
    await expect(page.getByText("Workflow 30", { exact: true })).toBeAttached();

    await scrollSidebar(page, 420);
    const scrolled = await sidebarScrollTop(page);
    expect(scrolled).toBeGreaterThan(0);

    await page.getByRole("button", { name: "Collapse navigation" }).click();
    expect(await sidebarScrollTop(page)).toBe(scrolled);

    await page.getByRole("button", { name: "Expand navigation" }).click();
    expect(await sidebarScrollTop(page)).toBe(scrolled);
    await page.screenshot({ path: `${SHOTS}/sidebar-scroll-restored-1440.png` });

    // The Ctrl+B overlay is the same kept-mounted sidebar at the rail, so the
    // list's scroll has to survive the drawer too — and closing it must put
    // focus back on the control that had it before the shortcut.
    await page.setViewportSize({ width: 800, height: 560 });
    const nav = page.getByRole("button", { name: "Workflows", exact: true });
    await nav.focus();
    await page.keyboard.press("Control+b");
    await expect(page.getByRole("dialog", { name: "Sidebar" })).toBeVisible();
    expect(await sidebarScrollTop(page)).toBe(scrolled);
    await page.screenshot({ path: `${SHOTS}/sidebar-overlay-800.png` });

    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Sidebar" })).toHaveCount(0);
    await expect(nav).toBeFocused();
  });
});

test.describe("floating chrome", () => {
  test("clears the status bar and run-follow pill at 800 and 1440", async ({
    page,
  }) => {
    await installShellIpc(page, { runningRun: true });
    await page.setViewportSize({ width: 1440, height: 900 });
    await openWorkflowTab(page);

    // Start a lesson and return to the workspace: the companion now floats
    // above the canvas where the status bar and the pill live.
    await page.getByRole("button", { name: "Tutorials" }).click();
    await page
      .getByRole("button", { name: /Build and run your first workflow/ })
      .click();
    await page.getByRole("button", { name: "Follow along" }).click();
    // Follow along already navigates back to the workspace.
    await expect(page).toHaveURL(new RegExp(`${WORKSPACE_PATH}$`));
    await expect(page.getByRole("complementary", { name: "Follow along" })).toBeVisible();
    await page.waitForSelector(".react-flow__node");

    // A live run engages following; the zoom control then suspends it, which
    // is the only state that shows the follow pill.
    await page.getByRole("button", { name: "Run", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Cancel", exact: true }),
    ).toBeVisible();
    await page.evaluate(() => {
      window.__EMIT_RUN__?.({
        kind: "node.status",
        runId: "run-l4",
        nodeId: "request-1",
        status: "running",
        variables: {},
      });
    });
    await page.locator(".react-flow__controls-zoomin").click();
    const pill = page.getByRole("button", { name: "Resume follow" });
    await expect(pill).toBeVisible();

    // A rename is a quick, non-destructive toast from the sidebar menu.
    const row = page
      .getByRole("complementary", { name: "Sidebar" })
      .getByRole("button", { name: new RegExp(DESKTOP_WORKFLOW.name) })
      .first();
    await row.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Rename…" }).click();
    await page.getByRole("textbox", { name: "Rename workflow" }).fill("Renamed");
    await page.getByRole("button", { name: "Rename", exact: true }).click();
    const toast = page.locator("[data-sonner-toast]").first();
    await expect(toast).toBeVisible();

    async function assertClear(): Promise<void> {
      const status = page.getByText("Running…", { exact: true });
      await expect(status).toBeVisible();
      const companion = page.locator(".absolute.z-30").first();
      const companionBox = await box(page, companion);
      const statusBox = await box(page, status);
      const pillBox = await box(page, pill);
      const toastBox = await box(page, toast);

      expect(overlaps(companionBox, statusBox)).toBe(false);
      expect(overlaps(companionBox, pillBox)).toBe(false);
      expect(overlaps(toastBox, statusBox)).toBe(false);
      expect(overlaps(toastBox, pillBox)).toBe(false);
      expect(overlaps(toastBox, companionBox)).toBe(false);
    }

    await assertClear();
    await page.screenshot({ path: `${SHOTS}/floating-chrome-1440.png` });

    await page.setViewportSize({ width: 800, height: 560 });
    await expect(pill).toBeVisible();
    // The toast has a four-second life; a second rename at the narrow width
    // puts a fresh one on screen for the shot.
    if ((await toast.count()) === 0 || !(await toast.isVisible())) {
      await page.getByRole("button", { name: "Toggle sidebar" }).click();
      const narrowRow = page
        .getByRole("dialog", { name: "Sidebar" })
        .getByRole("button", { name: new RegExp(DESKTOP_WORKFLOW.name) })
        .first();
      await narrowRow.click({ button: "right" });
      await page.getByRole("menuitem", { name: "Rename…" }).click();
      await page
        .getByRole("textbox", { name: "Rename workflow" })
        .fill("Renamed again");
      await page.getByRole("button", { name: "Rename", exact: true }).click();
      await page.locator(".fixed.inset-0.z-40").click();
    }
    await expect(page.locator("[data-sonner-toast]").first()).toBeVisible();
    await assertClear();
    await page.screenshot({ path: `${SHOTS}/floating-chrome-800.png` });
  });
});

test.describe("keyboard focus", () => {
  test("ContextMenu returns Escape focus to the row that opened it", async ({
    page,
  }) => {
    await installShellIpc(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await navigateDesktop(page, WORKSPACE_PATH);

    const row = page
      .getByRole("complementary", { name: "Sidebar" })
      .getByRole("button", { name: new RegExp(DESKTOP_WORKFLOW.name) })
      .first();
    await row.focus();
    await page.keyboard.press("Shift+F10");
    await expect(page.getByRole("menu", { name: `Workflow "${DESKTOP_WORKFLOW.name}"` })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(row).toBeFocused();
    await page.screenshot({ path: `${SHOTS}/context-menu-focus-return-1440.png` });
  });

  test("canvas node menu search draws the canvas focus ring", async ({ page }) => {
    await installShellIpc(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await openWorkflowTab(page);

    await page
      .locator(".react-flow__pane")
      .first()
      .click({ button: "right", position: { x: 420, y: 300 } });
    const search = page.getByRole("textbox", { name: "Search nodes" });
    await expect(search).toBeVisible();
    await expect(search).toBeFocused();

    const outline = await search.evaluate((element) => {
      const style = getComputedStyle(element);
      const probe = document.createElement("span");
      probe.style.color = "var(--aw-select)";
      document.body.append(probe);
      const select = getComputedStyle(probe).color;
      probe.remove();
      return {
        color: style.outlineColor,
        style: style.outlineStyle,
        width: style.outlineWidth,
        select,
        focused: element.matches(":focus-visible"),
      };
    });
    expect(outline.focused).toBe(true);
    expect(outline.style).toBe("solid");
    expect(outline.width).toBe("2px");
    expect(outline.color).toBe(outline.select);
    // The search row keeps its 40px under the menu's max-height; squeezed to
    // the input's own height, the menu's overflow clipped the ring's top edge.
    const rowHeight = await search.evaluate(
      (element) => element.parentElement?.getBoundingClientRect().height ?? 0,
    );
    expect(rowHeight).toBe(40);
    await page.screenshot({ path: `${SHOTS}/canvas-node-menu-focus-ring-1440.png` });
  });
});
