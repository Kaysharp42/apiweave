import { expect, test, type Page } from "@playwright/test";
import { captureEvidence, navigateDesktop } from "./fixtures/desktop";

/**
 * "Move to project…" from the canvas.
 *
 * One dialog and one IPC path serve both the sidebar and the canvas, so this
 * spec proves the canvas reaches it: open a workflow, open the toolbar's `⋯`
 * menu (present at every density, and at the labelled density it holds only
 * this item), pick a project, and assert the request that left the renderer.
 * It also checks the right panel's tabs, which no longer include Settings.
 */

const WORKSPACE = {
  workspaceId: "workspace-personal",
  slug: "personal",
  name: "Personal",
  description: null,
  isPersonal: true,
  rev: 0,
  createdAt: "2026-07-20T00:00:00.000Z",
  updatedAt: "2026-07-20T00:00:00.000Z",
} as const;

const PROJECT_A = {
  collectionId: "project-checkout",
  workspaceId: WORKSPACE.workspaceId,
  name: "Checkout",
  description: null,
  color: null,
  workflowCount: 1,
  workflowOrder: [],
  rev: 0,
  createdAt: "2026-07-20T00:00:00.000Z",
  updatedAt: "2026-07-20T00:00:00.000Z",
} as const;

const PROJECT_B = {
  ...PROJECT_A,
  collectionId: "project-billing",
  name: "Billing",
  workflowCount: 0,
} as const;

const WORKFLOW = {
  workflowId: "workflow-place-order",
  workspaceId: WORKSPACE.workspaceId,
  name: "Place order",
  description: "Starts in Checkout",
  nodes: [
    {
      nodeId: "start-1",
      type: "start",
      label: "Start",
      position: { x: 80, y: 140 },
      config: {},
    },
  ],
  edges: [],
  variables: {},
  tags: [],
  collectionId: PROJECT_A.collectionId,
  selectedEnvironmentId: null,
  nodeTemplates: [],
  rev: 0,
  createdAt: "2026-07-20T00:00:00.000Z",
  updatedAt: "2026-07-20T00:00:00.000Z",
} as const;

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

async function installBridge(
  page: Page,
  storage: Readonly<Record<string, string>> = {},
): Promise<void> {
  await page.addInitScript(
    ({ seed, storage: seeded }) => {
      for (const [key, value] of Object.entries(seeded)) {
        localStorage.setItem(key, value);
      }
      window.__E2E_CALLS__ = [];
      // The move is written back into this row, so reopening the dialog can
      // preselect the project it landed in.
      let current: { readonly [key: string]: unknown } = { ...seed.workflow };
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

      // Answers by `domain.action`; the move is written back into `current`.
      const answers: Record<string, (payload: unknown) => unknown> = {
        "workspaces.list": () => [seed.workspace],
        "workflows.list": () => ({ items: [current], total: 1 }),
        "workflows.listItems": () => ({ items: [toItem(current)], total: 1 }),
        "workflows.get": () => current,
        "workflows.update": () => current,
        "workflows.attachToCollection": (payload) => {
          const { collectionId } = payload as {
            collectionId: string | null;
          };
          current = {
            ...current,
            collectionId,
            rev: (current.rev as number) + 1,
          };
          return current;
        },
        "projects.list": () => ({
          items: [seed.projectA, seed.projectB],
          total: 2,
        }),
        "runs.getLatest": () => null,
        "runs.getLatestFailed": () => null,
      };
      const answerFor = (
        domain: string,
        action: string,
      ): ((payload: unknown) => unknown) | undefined => {
        const listed =
          ["environments", "runs", "secrets"].includes(domain) &&
          action.startsWith("list");
        return answers[`${domain}.${action}`] ?? (listed ? () => list : undefined);
      };

      window.__APIWEAVE_IPC__ = {
        invoke: async (domain, action, payload) => {
          window.__E2E_CALLS__?.push({ domain, action, payload });
          const answer = answerFor(domain, action);
          if (answer === undefined) {
            return {
              ok: false as const,
              error: {
                code: "not_found" as const,
                message: `Unhandled E2E IPC call: ${domain}.${action}`,
              },
            };
          }
          return { ok: true as const, data: answer(payload) };
        },
        onRunProgress: () => () => undefined,
        onWorkflowChanged: () => () => undefined,
      };
    },
    {
      seed: {
        workspace: WORKSPACE,
        workflow: WORKFLOW,
        projectA: PROJECT_A,
        projectB: PROJECT_B,
      },
      storage,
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

async function openWorkflow(page: Page): Promise<void> {
  await navigateDesktop(page, "/personal/workflows");
  await page
    .getByRole("complementary", { name: "Sidebar" })
    .getByRole("button", { name: /Place order/ })
    .click();
  await expect(page.getByRole("tab", { name: /Place order/ })).toBeVisible();
}

async function openMoveDialog(page: Page): Promise<void> {
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Move to project…" }).click();
  await expect(
    page.getByRole("combobox", { name: "Target project" }),
  ).toBeVisible();
}

test.describe("canvas move to project", () => {
  // 1440x900 is the width the brief's shots use; it is also where the toolbar
  // stays at its labelled density, the one Q1 changes.
  test.use({ viewport: { width: 1440, height: 900 } });

  test.beforeEach(async ({ page }) => {
    await installBridge(page);
  });

  test("moves through the toolbar menu and offers Variables, Functions and Runs in the panel", async ({
    page,
  }) => {
    await openWorkflow(page);

    await page.getByRole("button", { name: "More actions" }).click();
    // Q1: at the labelled density the menu exists for this one item.
    await expect(page.getByRole("menuitem")).toHaveCount(1);
    await expect(
      page.getByRole("menuitem", { name: "Move to project…" }),
    ).toBeVisible();
    await page.getByRole("menuitem", { name: "Move to project…" }).click();

    const select = page.getByRole("combobox", { name: "Target project" });
    await expect(select).toHaveValue(PROJECT_A.collectionId);
    await select.selectOption(PROJECT_B.collectionId);
    await page.getByRole("button", { name: "Move" }).click();

    await expect
      .poll(async () => await callsOf(page, "workflows", "attachToCollection"))
      .toContainEqual(
        expect.objectContaining({
          payload: expect.objectContaining({
            workspaceId: WORKSPACE.workspaceId,
            workflowId: WORKFLOW.workflowId,
            collectionId: PROJECT_B.collectionId,
          }),
        }),
      );

    // Reopening preselects where the move landed.
    await openMoveDialog(page);
    await expect(
      page.getByRole("combobox", { name: "Target project" }),
    ).toHaveValue(PROJECT_B.collectionId);
    await page.getByRole("button", { name: "Cancel" }).click();

    // The Settings tab is gone; the strip is exactly the three inspectors.
    await page.getByRole("button", { name: "Show panel" }).click();
    const tabs = page.getByRole("tablist", { name: "Panel tabs" });
    await expect(tabs.getByRole("tab")).toHaveText([
      "Variables",
      "Functions",
      "Runs",
    ]);
  });

  test("the sidebar's dialog opens on the project the canvas moved it to", async ({
    page,
  }) => {
    await openWorkflow(page);
    await openMoveDialog(page);
    await page
      .getByRole("combobox", { name: "Target project" })
      .selectOption(PROJECT_B.collectionId);
    await page.getByRole("button", { name: "Move" }).click();

    await expect
      .poll(async () => await callsOf(page, "workflows", "attachToCollection"))
      .toHaveLength(1);

    await page
      .getByRole("complementary", { name: "Sidebar" })
      .getByRole("button", { name: /Place order/ })
      .click({ button: "right" });
    await page.getByRole("menuitem", { name: "Move to project…" }).click();

    await expect(
      page.getByRole("combobox", { name: "Target project" }),
    ).toHaveValue(PROJECT_B.collectionId);
  });
});

for (const theme of ["light", "dark"] as const) {
  test.describe(`canvas move to project — ${theme}`, () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test("captures the menu, the dialog and the two-tab panel at 280px", async ({
      page,
    }) => {
      await installBridge(page, {
        "apiweave:v1:themePreference": theme,
      });
      await openWorkflow(page);

      await page.getByRole("button", { name: "More actions" }).click();
      await captureEvidence(page, `round-d-p-menu-labels-${theme}.png`);

      await page.getByRole("menuitem", { name: "Move to project…" }).click();
      await expect(
        page.getByRole("combobox", { name: "Target project" }),
      ).toBeVisible();
      await captureEvidence(page, `round-d-p-dialog-${theme}.png`);
      await page.getByRole("button", { name: "Cancel" }).click();

      await page.getByRole("button", { name: "Show panel" }).click();
      // The pane starts at its 320px preference; pull the sash right, towards
      // the right edge, to the 280px minimum so the shot is of the narrowest
      // panel.
      const separator = page.locator(".sash:not(.sash-disabled)").first();
      const box = await separator.boundingBox();
      if (box) {
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + 40, box.y + box.height / 2, {
          steps: 8,
        });
        await page.mouse.up();
      }
      await expect(
        page.getByRole("tablist", { name: "Panel tabs" }),
      ).toBeVisible();
      await captureEvidence(page, `round-d-p-panel-280-${theme}.png`);
    });
  });
}
