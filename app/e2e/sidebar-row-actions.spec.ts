import { expect, test, type Locator, type Page } from "@playwright/test";
import { navigateDesktop } from "./fixtures/desktop";

/**
 * Right-click actions on the sidebar's project and workflow rows.
 *
 * The shared `installDesktopIpc` fixture serves one workspace and no projects,
 * which is exactly the shape these menus have nothing to offer for: a move needs
 * a second workspace to move into and a project to move between. So this spec
 * installs its own bridge, and records every call so a move can be asserted on
 * the request that left the renderer rather than on a toast.
 */

const PERSONAL = {
  workspaceId: "workspace-personal",
  slug: "personal",
  name: "Personal",
  description: null,
  isPersonal: true,
  rev: 0,
  createdAt: "2026-07-20T00:00:00.000Z",
  updatedAt: "2026-07-20T00:00:00.000Z",
} as const;

const TEAM = {
  ...PERSONAL,
  workspaceId: "workspace-team",
  slug: "team",
  name: "Team space",
  isPersonal: false,
} as const;

const PROJECT = {
  collectionId: "project-checkout",
  workspaceId: PERSONAL.workspaceId,
  name: "Checkout",
  description: null,
  color: null,
  workflowCount: 1,
  workflowOrder: [],
  rev: 0,
  createdAt: "2026-07-20T00:00:00.000Z",
  updatedAt: "2026-07-20T00:00:00.000Z",
} as const;

const ATTACHED_WORKFLOW = {
  workflowId: "workflow-attached",
  workspaceId: PERSONAL.workspaceId,
  name: "Place order",
  description: "In the Checkout project",
  nodes: [
    { nodeId: "start-1", type: "start", label: "Start", position: { x: 0, y: 0 }, config: {} },
    {
      nodeId: "call-1",
      type: "workflow",
      label: "Call login",
      position: { x: 200, y: 0 },
      config: { targetWorkflowId: "workflow-loose", targetWorkflowName: "Log in" },
    },
  ],
  edges: [],
  variables: {},
  tags: [],
  collectionId: PROJECT.collectionId,
  selectedEnvironmentId: "env-staging",
  nodeTemplates: [],
  rev: 0,
  createdAt: "2026-07-20T00:00:00.000Z",
  updatedAt: "2026-07-20T00:00:00.000Z",
} as const;

const LOOSE_WORKFLOW = {
  ...ATTACHED_WORKFLOW,
  workflowId: "workflow-loose",
  name: "Log in",
  description: "In no project",
  nodes: [ATTACHED_WORKFLOW.nodes[0]],
  collectionId: null,
  selectedEnvironmentId: null,
} as const;

const STAGING_ENV = {
  environmentId: "env-staging",
  workspaceId: PERSONAL.workspaceId,
  name: "Staging",
  description: null,
  scopeType: "workspace",
  scopeId: PERSONAL.workspaceId,
  variables: {},
  swaggerDocUrl: null,
  rev: 0,
  createdAt: "2026-07-20T00:00:00.000Z",
  updatedAt: "2026-07-20T00:00:00.000Z",
} as const;

/** Every `domain.action` the renderer invoked, with its payload. */
interface RecordedCall {
  readonly domain: string;
  readonly action: string;
  readonly payload: unknown;
}

declare global {
  interface Window {
    __E2E_CALLS__?: RecordedCall[];
  }
}

interface BridgeOptions {
  /** Seeded before the app boots, e.g. `autoSaveEnabled: "false"`. */
  readonly storage?: Readonly<Record<string, string>>;
}

async function installBridge(
  page: Page,
  options: BridgeOptions = {},
): Promise<void> {
  await page.addInitScript(
    ({ seed, storage }) => {
      // App settings are read from localStorage on first render.
      for (const [key, value] of Object.entries(storage)) {
        localStorage.setItem(key, value);
      }
      window.__E2E_CALLS__ = [];
      const list = { items: [] as unknown[], total: 0 };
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
      // `get` and `update` answer for the workflow the renderer names: the
      // sidebar opens one by id, and a rename echoes that row back.
      const byId = (payload: unknown) =>
        (payload as { workflowId?: string }).workflowId ===
        seed.attached.workflowId
          ? seed.attached
          : seed.loose;
      // One entry per `domain.action` the sidebar reaches for, so adding a call
      // is one line rather than another branch.
      const answers: Record<string, (payload: unknown) => unknown> = {
        "workspaces.list": () => [seed.personal, seed.team],
        "workflows.list": () => ({
          items: [seed.loose, seed.attached],
          total: 2,
        }),
        "workflows.listItems": () => ({
          items: [toItem({ ...seed.loose }), toItem({ ...seed.attached })],
          total: 2,
        }),
        "workflows.get": (payload) => byId(payload),
        "workflows.update": (payload) => {
          const base = byId(payload);
          const { name } = payload as { name?: string };
          return { ...base, name: name ?? base.name };
        },
        "workflows.moveToWorkspace": () => seed.loose,
        "workflows.reorder": (payload) => ({
          workflowIds: (payload as { workflowIds: string[] }).workflowIds,
        }),
        "workflows.attachToCollection": () => seed.loose,
        "projects.list": (payload) =>
          (payload as { workspaceId?: string }).workspaceId ===
          seed.personal.workspaceId
            ? { items: [seed.project], total: 1 }
            : list,
        "projects.update": (payload) => ({
          ...seed.project,
          name: (payload as { name?: string }).name ?? seed.project.name,
        }),
        "projects.moveToWorkspace": () => seed.project,
        "environments.list": () => ({ items: [seed.env], total: 1 }),
        "secrets.list": () => [],
      };
      // Run history reads are spread across the UI, so match on the prefix.
      const prefixed: ReadonlyArray<readonly [string, () => unknown]> = [
        ["runs.list", () => list],
        ["runs.history", () => ({ items: [], nextCursor: null })],
      ];
      window.__APIWEAVE_IPC__ = {
        invoke: async (domain, action, payload) => {
          window.__E2E_CALLS__?.push({ domain, action, payload });
          const key = `${domain}.${action}`;
          const answer =
            answers[key] ??
            prefixed.find(([candidate]) => key.startsWith(candidate))?.[1];
          if (answer) {
            return { ok: true as const, data: answer(payload) };
          }
          return {
            ok: false as const,
            error: {
              code: "not_found" as const,
              message: `Unhandled E2E IPC call: ${key}`,
            },
          };
        },
        onRunProgress: () => () => undefined,
      };
    },
    {
      seed: {
        personal: PERSONAL,
        team: TEAM,
        project: PROJECT,
        attached: ATTACHED_WORKFLOW,
        loose: LOOSE_WORKFLOW,
        env: STAGING_ENV,
      },
      storage: options.storage ?? {},
    },
  );
}

function callsOf(page: Page, domain: string, action: string) {
  return page.evaluate(
    ({ domain: d, action: a }) =>
      (window.__E2E_CALLS__ ?? []).filter(
        (call) => call.domain === d && call.action === a,
      ),
    { domain, action },
  );
}

/** Every workflow row query stays inside the sidebar landmark. */
function sidebarRow(page: Page, name: RegExp) {
  return page
    .getByRole("complementary", { name: "Sidebar" })
    .getByRole("button", { name });
}

/** The row's own box: the button's parent, which carries the wash. */
function rowSurfaceOf(row: Locator): Locator {
  return row.locator("..");
}

/** The row's action strip, the absolutely positioned sibling of its button. */
function rowStripOf(row: Locator): Locator {
  return rowSurfaceOf(row).locator("div.absolute").first();
}

/** The row's computed background; transparent when no wash is painted. */
function rowBackground(row: Locator): Promise<string> {
  return rowSurfaceOf(row).evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );
}

/**
 * Focus the row through the keyboard rather than `focus()` alone, so Chromium
 * treats it as keyboard focus and matches `:focus-visible` reliably.
 */
async function keyboardFocusRow(page: Page, row: Locator): Promise<void> {
  await row.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(row).toBeFocused();
}

/**
 * The projects list is a nav-section switch, not a route — `MainLayout` refetches
 * projects when the section changes, so clicking the rail is the only way in.
 */
async function openProjectsSection(page: Page): Promise<void> {
  await navigateDesktop(page, "/personal/workflows");
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Projects", exact: true })
    .click();
}

test.describe("sidebar row right-click actions", () => {
  test.beforeEach(async ({ page }) => {
    await installBridge(page);
  });

  test("a workflow row offers rename and both moves", async ({ page }) => {
    await navigateDesktop(page, "/personal/workflows");

    const row = sidebarRow(page, /Log in/);
    await expect(row).toBeVisible();
    await row.click({ button: "right" });

    const menu = page.getByRole("menu", { name: 'Workflow "Log in"' });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Rename…" })).toBeVisible();
    await expect(
      menu.getByRole("menuitem", { name: "Move to project…" }),
    ).toBeVisible();
    await expect(
      menu.getByRole("menuitem", { name: "Move to workspace…" }),
    ).toBeVisible();
    await expect(
      menu.getByRole("menuitem", { name: "Delete workflow…" }),
    ).toBeVisible();
    // Delete is the last, separated item — the only place it is offered.
    await expect(menu.getByRole("menuitem").last()).toHaveText(
      "Delete workflow…",
    );

    // Escape must dismiss it — a context menu with no keyboard exit traps focus.
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
  });

  test("renaming a workflow opens on its current name and sends the new one", async ({
    page,
  }) => {
    await navigateDesktop(page, "/personal/workflows");

    await sidebarRow(page, /Log in/).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Rename…" }).click();

    const input = page.getByRole("textbox", { name: "Rename workflow" });
    await expect(input).toHaveValue("Log in");

    await input.fill("Sign in");
    await page.getByRole("button", { name: "Rename" }).click();

    await expect
      .poll(async () => await callsOf(page, "workflows", "update"))
      .toContainEqual(
        expect.objectContaining({
          payload: expect.objectContaining({
            workflowId: LOOSE_WORKFLOW.workflowId,
            name: "Sign in",
          }),
        }),
      );
  });

  test("moving a workflow to a project lists the workspace's projects", async ({
    page,
  }) => {
    await navigateDesktop(page, "/personal/workflows");

    await sidebarRow(page, /Log in/).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Move to project…" }).click();

    const select = page.getByRole("combobox", { name: "Target project" });
    await expect(select).toBeVisible();
    await expect(select.getByRole("option")).toHaveText([
      "No project",
      "Checkout",
    ]);

    await select.selectOption(PROJECT.collectionId);
    await page.getByRole("button", { name: "Move" }).click();

    await expect
      .poll(async () => await callsOf(page, "workflows", "attachToCollection"))
      .toContainEqual(
        expect.objectContaining({
          payload: expect.objectContaining({
            workflowId: LOOSE_WORKFLOW.workflowId,
            collectionId: PROJECT.collectionId,
          }),
        }),
      );
  });

  test("moving a workflow to another workspace spells out what it drops", async ({
    page,
  }) => {
    await navigateDesktop(page, "/personal/workflows");

    // The attached workflow is the interesting one: it has a project, a selected
    // environment and a Call workflow target, so all three warnings are due.
    await sidebarRow(page, /Place order/).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Move to workspace…" }).click();

    const destination = page.getByRole("combobox", {
      name: "Destination workspace",
      exact: true,
    });
    // Only the OTHER workspace is offered — moving somewhere it already is would
    // be rejected by the service as a validation error.
    await expect(destination.getByRole("option")).toHaveText(["Team space"]);

    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Staging");
    await expect(dialog).toContainText("Call workflow node");
    await expect(dialog).toContainText("leaves");

    await page.getByRole("button", { name: "Move" }).click();

    await expect
      .poll(async () => await callsOf(page, "workflows", "moveToWorkspace"))
      .toContainEqual(
        expect.objectContaining({
          payload: expect.objectContaining({
            workflowId: ATTACHED_WORKFLOW.workflowId,
            targetWorkspaceId: TEAM.workspaceId,
            targetCollectionId: null,
          }),
        }),
      );
  });

  test("a project row offers rename and a workspace move", async ({ page }) => {
    await openProjectsSection(page);

    const row = sidebarRow(page, /Checkout/);
    await expect(row).toBeVisible();
    await row.click({ button: "right" });

    const menu = page.getByRole("menu", { name: 'Project "Checkout"' });
    await expect(menu.getByRole("menuitem", { name: "Rename…" })).toBeVisible();
    await expect(
      menu.getByRole("menuitem", { name: "Move to workspace…" }),
    ).toBeVisible();
    // A project has no "move to project" — the hierarchy is only two deep.
    await expect(
      menu.getByRole("menuitem", { name: "Move to project…" }),
    ).toHaveCount(0);
    await expect(
      menu.getByRole("menuitem", { name: "Delete project…" }),
    ).toBeVisible();
    await expect(menu.getByRole("menuitem").last()).toHaveText(
      "Delete project…",
    );

    await menu.getByRole("menuitem", { name: "Rename…" }).click();
    const input = page.getByRole("textbox", { name: "Rename project" });
    await expect(input).toHaveValue("Checkout");

    await input.fill("Cart");
    await page.getByRole("button", { name: "Rename" }).click();

    await expect
      .poll(async () => await callsOf(page, "projects", "update"))
      .toContainEqual(
        expect.objectContaining({
          payload: expect.objectContaining({
            collectionId: PROJECT.collectionId,
            name: "Cart",
          }),
        }),
      );
  });

  test("a project move reports the workflows travelling with it", async ({
    page,
  }) => {
    await openProjectsSection(page);

    await sidebarRow(page, /Checkout/).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Move to workspace…" }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("1 workflow move");
    // A project move offers no destination project — its own comes along.
    await expect(
      dialog.getByRole("combobox", {
        name: "Project in the destination workspace",
        exact: true,
      }),
    ).toHaveCount(0);

    await page.getByRole("button", { name: "Move" }).click();

    await expect
      .poll(async () => await callsOf(page, "projects", "moveToWorkspace"))
      .toContainEqual(
        expect.objectContaining({
          payload: expect.objectContaining({
            collectionId: PROJECT.collectionId,
            targetWorkspaceId: TEAM.workspaceId,
          }),
        }),
      );
  });
});

test.describe("sidebar rename of the open workflow", () => {
  test.beforeEach(async ({ page }) => {
    // Auto-save off: the edit below must survive the rename without a save
    // putting it on the server first.
    await installBridge(page, {
      storage: { "apiweave:v1:autoSaveEnabled": "false" },
    });
  });

  test("keeps the unsaved canvas edits and shows the new name", async ({
    page,
  }) => {
    await navigateDesktop(page, "/personal/workflows");

    // Open the workflow in a tab, then make an edit no save will write.
    await sidebarRow(page, /Log in/).click();
    const nodes = page.locator(".react-flow__node");
    await expect(nodes).toHaveCount(1);

    await page.locator('.react-flow__node[data-id="start-1"]').click();
    await page.keyboard.press("Delete");
    await expect(nodes).toHaveCount(0);
    await expect(page.getByText("Unsaved changes")).toBeVisible();

    // Renaming rewrites the row's metadata. The echo carries the graph the
    // server still has, with that node — adopting it would throw the edit away.
    await sidebarRow(page, /Log in/).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Rename…" }).click();
    const input = page.getByRole("textbox", { name: "Rename workflow" });
    await input.fill("Log in v2");
    await page.getByRole("button", { name: "Rename" }).click();

    await expect(page.getByRole("tab", { name: /Log in v2/ })).toBeVisible();
    await expect(nodes).toHaveCount(0);
    await expect(page.getByText("Unsaved changes")).toBeVisible();
  });
});

test.describe("sidebar row quick actions", () => {
  test.beforeEach(async ({ page }) => {
    await installBridge(page);
  });

  test("a workflow's hover strip offers export but not delete", async ({
    page,
  }) => {
    await navigateDesktop(page, "/personal/workflows");

    const row = sidebarRow(page, /Log in/);
    await row.hover();

    await expect(
      row.locator("..").getByRole("button", { name: "Export workflow" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Delete workflow permanently" }),
    ).toHaveCount(0);
  });

  test("a project's hover strip offers export but not delete", async ({
    page,
  }) => {
    await openProjectsSection(page);

    const row = sidebarRow(page, /Checkout/);
    await row.hover();

    await expect(
      row.locator("..").getByRole("button", { name: "Export project" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Delete project permanently" }),
    ).toHaveCount(0);
  });

  test("Shift+F10 opens a workflow row's menu from the keyboard", async ({
    page,
  }) => {
    await navigateDesktop(page, "/personal/workflows");

    await sidebarRow(page, /Log in/).focus();
    await page.keyboard.press("Shift+F10");

    const menu = page.getByRole("menu", { name: 'Workflow "Log in"' });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("menuitem").last()).toHaveText(
      "Delete workflow…",
    );

    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
  });

  test("the ContextMenu key opens a project row's menu", async ({ page }) => {
    await openProjectsSection(page);

    await sidebarRow(page, /Checkout/).focus();
    await page.keyboard.press("ContextMenu");

    const menu = page.getByRole("menu", { name: 'Project "Checkout"' });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("menuitem").last()).toHaveText(
      "Delete project…",
    );
  });
});

test.describe("sidebar row keyboard-only wash", () => {
  test.beforeEach(async ({ page }) => {
    await installBridge(page);
  });

  test("a mouse click leaves the row plain once the pointer leaves", async ({
    page,
  }) => {
    await openProjectsSection(page);

    const row = sidebarRow(page, /Checkout/);
    const strip = rowStripOf(row);
    await row.hover();
    await expect(strip).toHaveCSS("opacity", "1");

    // The click focuses the row, but not `:focus-visible`: neither the wash nor
    // the strip may follow it.
    await row.click();
    await page.mouse.move(900, 700);

    await expect.poll(() => rowBackground(row)).toBe("rgba(0, 0, 0, 0)");
    await expect(strip).toHaveCSS("opacity", "0");
  });

  test("a mouse-opened menu keeps the wash and the strip", async ({ page }) => {
    await openProjectsSection(page);

    const row = sidebarRow(page, /Checkout/);
    const strip = rowStripOf(row);
    await row.click({ button: "right" });
    // The menu takes focus into its portal, outside the row, and the pointer
    // moves onto it: neither hover nor focus is left on the row, so only the
    // open menu can be what keeps the strip.
    const menu = page.getByRole("menu", { name: 'Project "Checkout"' });
    await menu.getByRole("menuitem").last().hover();
    await expect(row).not.toBeFocused();

    await expect(strip).toHaveCSS("opacity", "1");
    await expect
      .poll(() => rowBackground(row))
      .not.toBe("rgba(0, 0, 0, 0)");

    await page.keyboard.press("Escape");
    // Move the pointer and focus off the row before checking the plain state.
    await page.mouse.click(900, 700);
    await expect(strip).toHaveCSS("opacity", "0");
  });

  test("keyboard focus reveals the wash and the strip", async ({ page }) => {
    await openProjectsSection(page);

    const row = sidebarRow(page, /Checkout/);
    await keyboardFocusRow(page, row);

    await expect
      .poll(() => rowBackground(row))
      .not.toBe("rgba(0, 0, 0, 0)");
    await expect(rowStripOf(row)).toHaveCSS("opacity", "1");
  });

  test("Tabbing onto an action button keeps the strip visible", async ({
    page,
  }) => {
    await openProjectsSection(page);

    const row = sidebarRow(page, /Checkout/);
    const strip = rowStripOf(row);
    const exportButton = strip.getByRole("button", { name: "Export project" });

    await keyboardFocusRow(page, row);
    for (let press = 0; press < 6; press += 1) {
      if (
        await exportButton.evaluate(
          (element) => element === document.activeElement,
        )
      ) {
        break;
      }
      await page.keyboard.press("Tab");
    }

    await expect(exportButton).toBeFocused();
    await expect(strip).toHaveCSS("opacity", "1");
    await expect
      .poll(() => rowBackground(row))
      .not.toBe("rgba(0, 0, 0, 0)");
  });
});

test.describe("sidebar row action visuals", () => {
  test.beforeEach(async ({ page }) => {
    await installBridge(page);
  });

  test("captures the workflow menu and the workspace-move dialog", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await navigateDesktop(page, "/personal/workflows");

    await sidebarRow(page, /Place order/).click({ button: "right" });
    await expect(page.getByRole("menu")).toBeVisible();
    await page.screenshot({ path: ".omo/evidence/workflow-context-menu.png" });

    await page.getByRole("menuitem", { name: "Move to workspace…" }).click();
    // The Headless UI dialog root is a zero-size wrapper — its panel is a `fixed`
    // child, so the visible landmark is the select, not the `role="dialog"` node.
    await expect(
      page.getByRole("combobox", { name: "Destination workspace", exact: true }),
    ).toBeVisible();
    await page.screenshot({ path: ".omo/evidence/move-to-workspace-dialog.png" });
  });
});

/**
 * The row's keyboard focus ring must stay wholly visible beside the action
 * strip. The strip floats over the plate's right end, so a ring drawn on the
 * row button is covered at its right, top and bottom edges; the ring is drawn
 * on the plate instead, above the strip.
 */
async function ringAndStrip(row: Locator) {
  return row.evaluate((button) => {
    const plate = button.parentElement as HTMLElement;
    const strip = plate.querySelector("div.absolute") as HTMLElement;
    const plateStyle = getComputedStyle(plate);
    const buttonStyle = getComputedStyle(button);
    // Read whichever box actually paints the ring, so this catches a ring
    // moved back onto the button.
    const plateOwnsRing =
      plate.matches(":has(> button:focus-visible)") &&
      plateStyle.outlineStyle !== "none" &&
      parseFloat(plateStyle.outlineWidth) > 0;
    const style = plateOwnsRing ? plateStyle : buttonStyle;
    const rect = (plateOwnsRing ? plate : button).getBoundingClientRect();
    const offset = parseFloat(style.outlineOffset) || 0;
    const stripRect = strip.getBoundingClientRect();
    return {
      outlineWidth: parseFloat(style.outlineWidth) || 0,
      // A second ring on the button itself (the browser's default comes back
      // when the button's own focus style is dropped) sits under the strip.
      buttonOutlineStyle: plateOwnsRing ? buttonStyle.outlineStyle : "none",
      // The ring's inner edge: everything inside this rect is clear of it.
      ring: {
        left: rect.left - offset,
        right: rect.right + offset,
        top: rect.top - offset,
        bottom: rect.bottom + offset,
      },
      strip: {
        left: stripRect.left,
        right: stripRect.right,
        top: stripRect.top,
        bottom: stripRect.bottom,
      },
    };
  });
}

function expectStripClearOfRing({
  ring,
  strip,
  outlineWidth,
  buttonOutlineStyle,
}: Awaited<ReturnType<typeof ringAndStrip>>): void {
  expect(outlineWidth).toBe(2);
  expect(buttonOutlineStyle).toBe("none");
  expect(strip.left).toBeGreaterThanOrEqual(ring.left);
  expect(strip.right).toBeLessThanOrEqual(ring.right);
  expect(strip.top).toBeGreaterThanOrEqual(ring.top);
  expect(strip.bottom).toBeLessThanOrEqual(ring.bottom);
}

test.describe("sidebar row focus ring", () => {
  test.beforeEach(async ({ page }) => {
    await installBridge(page);
  });

  test("an unselected project row's ring stays clear of its action strip", async ({
    page,
  }) => {
    await openProjectsSection(page);

    const row = sidebarRow(page, /Checkout/);
    await keyboardFocusRow(page, row);
    await expect(rowStripOf(row)).toHaveCSS("opacity", "1");

    expectStripClearOfRing(await ringAndStrip(row));
  });

  test("a selected workflow row's ring stays clear of its action strip", async ({
    page,
  }) => {
    await navigateDesktop(page, "/personal/workflows");

    const row = sidebarRow(page, /Log in/);
    await row.click();
    await expect(page.getByRole("tab", { name: /Log in/ })).toBeVisible();

    await keyboardFocusRow(page, row);
    await expect(rowStripOf(row)).toHaveCSS("opacity", "1");

    expectStripClearOfRing(await ringAndStrip(row));
  });

  test("a workflow row under a project keeps its whole ring", async ({
    page,
  }) => {
    await openProjectsSection(page);
    await sidebarRow(page, /Checkout/).click();

    const row = sidebarRow(page, /Place order/);
    await keyboardFocusRow(page, row);

    // The nested list clips its overflow, so a ring drawn outside the plate
    // loses its right and top edges there.
    const clipped = await row.evaluate((button) => {
      const plate = button.parentElement as HTMLElement;
      const style = getComputedStyle(plate);
      const grow =
        (parseFloat(style.outlineOffset) || 0) +
        (parseFloat(style.outlineWidth) || 0);
      const ring = plate.getBoundingClientRect();
      const list = plate.closest("ul") as HTMLElement;
      const box = list.getBoundingClientRect();
      const left = box.left + list.clientLeft;
      const top = box.top + list.clientTop;
      return {
        left: Math.max(0, left - (ring.left - grow)),
        right: Math.max(0, ring.right + grow - (left + list.clientWidth)),
        top: Math.max(0, top - (ring.top - grow)),
        bottom: Math.max(0, ring.bottom + grow - (top + list.clientHeight)),
      };
    });
    expect(clipped).toEqual({ left: 0, right: 0, top: 0, bottom: 0 });
  });

  test("an action button paints its own ring while it holds focus", async ({
    page,
  }) => {
    await openProjectsSection(page);

    const row = sidebarRow(page, /Checkout/);
    const exportButton = rowStripOf(row).getByRole("button", {
      name: "Export project",
    });

    await keyboardFocusRow(page, row);
    for (let press = 0; press < 6; press += 1) {
      if (
        await exportButton.evaluate(
          (element) => element === document.activeElement,
        )
      ) {
        break;
      }
      await page.keyboard.press("Tab");
    }

    await expect(exportButton).toBeFocused();
    await expect(exportButton).toHaveCSS("outline-width", "2px");
  });
});

test("a row is reordered by dragging it, with a line where it will land", async ({
  page,
}) => {
  await installBridge(page);
  await navigateDesktop(page, "/personal/workflows");
  const [first, second] = [
    sidebarRow(page, /Log in/),
    sidebarRow(page, /Place order/),
  ];
  const [from, to] = [await first.boundingBox(), await second.boundingBox()];
  if (from === null || to === null) throw new Error("the rows are not shown");
  expect(from.y).toBeLessThan(to.y);

  await page.mouse.move(from.x + 40, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + 40, to.y + to.height - 4, { steps: 8 });

  const line = () =>
    rowSurfaceOf(second).evaluate(
      (element) => getComputedStyle(element, "::after").height,
    );
  await expect.poll(line).toBe("2px");
  await page.screenshot({ path: ".omo/evidence/sidebar-reorder.png" });
  await page.mouse.up();

  await expect
    .poll(async () => (await callsOf(page, "workflows", "reorder"))[0]?.payload)
    .toEqual({
      workspaceId: PERSONAL.workspaceId,
      workflowIds: ["workflow-attached", "workflow-loose"],
    });
  await expect.poll(line).not.toBe("2px");
  const [movedFirst, movedSecond] = [
    await first.boundingBox(),
    await second.boundingBox(),
  ];
  expect(movedFirst?.y).toBeGreaterThan(movedSecond?.y ?? Infinity);
});
