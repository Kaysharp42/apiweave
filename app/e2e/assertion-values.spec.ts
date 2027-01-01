import { expect, test, type Page } from "@playwright/test";
import {
  DESKTOP_WORKFLOW,
  DESKTOP_WORKSPACE,
  installDesktopIpc,
  sidebarWorkflowButton,
} from "./fixtures/desktop";

interface Case {
  readonly path: string;
  readonly expected: string;
  readonly body: Record<string, unknown>;
  readonly sentence: string;
}

function workflowFor(item: Case) {
  return {
    ...DESKTOP_WORKFLOW,
    workflowId: "wf-assertion-values",
    name: "Assertion values",
    nodes: [
      {
        nodeId: "start-1",
        type: "start",
        label: "Start",
        position: { x: 60, y: 140 },
        config: {},
      },
      {
        nodeId: "request-1",
        type: "http-request",
        label: "Get order",
        position: { x: 260, y: 140 },
        config: {
          method: "GET",
          url: "https://api.example.com/order",
          continueOnFail: false,
        },
      },
      {
        nodeId: "assert-1",
        type: "assertion",
        label: "Check name",
        position: { x: 560, y: 140 },
        config: {
          assertions: [
            {
              source: "prev",
              path: item.path,
              operator: "equals",
              expectedValue: item.expected,
            },
          ],
        },
      },
      {
        nodeId: "end-1",
        type: "end",
        label: "End",
        position: { x: 860, y: 140 },
        config: {},
      },
    ],
    edges: [
      { edgeId: "e1", source: "start-1", target: "request-1" },
      { edgeId: "e2", source: "request-1", target: "assert-1" },
      {
        edgeId: "e3",
        source: "assert-1",
        target: "end-1",
        sourceHandle: "pass",
      },
    ],
  };
}

async function runFailingCheck(page: Page, item: Case): Promise<void> {
  const workflow = workflowFor(item);
  await installDesktopIpc(page, {
    workflow,
    storage: { "apiweave:v1:autoSaveEnabled": "false" },
  });
  await page.addInitScript(
    ({ workflow, workspace, item }) => {
      const bridge = (window as unknown as {
        __APIWEAVE_IPC__: {
          invoke: (d: string, a: string, p: unknown) => Promise<{ ok: boolean; data?: unknown }>;
          onRunProgress: (runId: string, cb: (event: unknown) => void) => () => void;
        };
      }).__APIWEAVE_IPC__;
      const baseInvoke = bridge.invoke.bind(bridge);
      const ok = (data: unknown) => ({ ok: true as const, data });
      let current: Record<string, unknown> = { ...workflow };
      const routes: Record<string, (payload: unknown) => { ok: true; data: unknown }> = {
        "workflows.get": () => ok(current),
        "workflows.update": (payload) => {
          const rest = { ...(payload as Record<string, unknown>) };
          delete rest["expectedRevision"];
          delete rest["workspaceId"];
          delete rest["workflowId"];
          current = { ...current, ...rest, rev: Number(current["rev"] ?? 0) + 1 };
          return ok(current);
        },
        "runs.checkInputs": () =>
          ok({
            workspaceId: workspace.workspaceId,
            workflowId: workflow.workflowId,
            workflowName: workflow.name,
            environment: null,
            missing: [],
          }),
        "runs.create": () => ok({ runId: "run-c43-1", iteration: null }),
        "runs.get": () =>
          ok({
            runId: "run-c43-1",
            startedAt: "2026-07-20T00:00:00.000Z",
            completedAt: "2026-07-20T00:00:00.039Z",
            nodeStatuses: {
              "start-1": "passed",
              "request-1": "passed",
              "assert-1": "failed",
              "end-1": "passed",
            },
            results: [
              {
                nodeId: "request-1",
                status: "passed",
                duration: 5,
                response: { statusCode: 200, headers: {}, body: item.body },
              },
              {
                nodeId: "assert-1",
                status: "failed",
                duration: 1,
                assertions: [
                  {
                    ruleIndex: 0,
                    source: "prev",
                    path: item.path,
                    operator: "equals",
                    sourceNodeId: "request-1",
                    expectedState: "literal",
                    expectedType: "string",
                    actualState: "present",
                    actualType: "string",
                    outcome: "fail",
                    reasonCode: "comparison-failed",
                  },
                ],
              },
            ],
            resolvedSecrets: [],
          }),
        "runs.history": () => ok({ items: [], nextCursor: null }),
      };
      bridge.invoke = async (domain, action, payload) => {
        const route = routes[`${domain}.${action}`];
        return route ? route(payload) : baseInvoke(domain, action, payload);
      };
      const listeners: ((event: unknown) => void)[] = [];
      bridge.onRunProgress = (_runId, callback) => {
        listeners.push(callback);
        (window as unknown as { __RUN_READY__?: boolean }).__RUN_READY__ = true;
        return () => {
          const index = listeners.indexOf(callback);
          if (index >= 0) listeners.splice(index, 1);
        };
      };
      (window as unknown as { __EMIT_RUN__?: (event: unknown) => void }).__EMIT_RUN__ = (event) => {
        for (const callback of [...listeners]) callback(event);
      };
    },
    { workflow, workspace: DESKTOP_WORKSPACE, item },
  );

  await page.goto(
    `/#/${DESKTOP_WORKSPACE.slug}/workflows/${workflow.workflowId}`,
    { waitUntil: "domcontentloaded" },
  );
  const entry = sidebarWorkflowButton(page, workflow.name);
  await entry.waitFor({ state: "visible", timeout: 30_000 });
  await entry.click();
  await page.waitForSelector(".react-flow__node", { timeout: 30_000 });
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await page.waitForFunction(
    () => (window as unknown as { __RUN_READY__?: boolean }).__RUN_READY__ === true,
    undefined,
    { timeout: 30_000 },
  );
  await page.evaluate(() => {
    (window as unknown as { __EMIT_RUN__: (event: unknown) => void }).__EMIT_RUN__({
      kind: "run.finished",
      runId: "run-c43-1",
      status: "failed",
    });
  });
}

async function openEditor(page: Page): Promise<void> {
  await page.locator('.react-flow__node[data-id="assert-1"]').click();
  await page
    .getByRole("button", { name: "Edit Check name in the full editor" })
    .click();
  await expect(page.getByLabel("Node name")).toHaveValue("Check name");
}

test.describe("Assertion failure sentences", () => {
  test("shows expected Rose and received Ivy on the card and in the editor", async ({
    page,
  }) => {
    await runFailingCheck(page, {
      path: "response.body.name",
      expected: "Rose",
      body: { name: "Ivy" },
      sentence: "body.name: expected Rose, received Ivy",
    });

    await expect(
      page.getByText("body.name: expected Rose, received Ivy"),
    ).toBeVisible();

    await openEditor(page);
    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByText("body.name: expected Rose, received Ivy"),
    ).toBeVisible();
    await expect(dialog.locator("details")).not.toHaveAttribute("open");

    await dialog.getByLabel("Expected value").fill("Ivy");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await openEditor(page);
    const reopened = page.getByRole("dialog");
    await expect(
      reopened.getByText("body.name: expected Rose, received Ivy"),
    ).toBeVisible();
    await expect(
      reopened.getByText("body.name: expected Ivy, received Ivy"),
    ).toHaveCount(0);

    const show = reopened.getByRole("button", { name: "Show in answer" });
    await expect(show).toHaveAttribute("title", "Open the answer of Get order");
    await show.click();
    await expect(page.getByLabel("Node name")).toHaveValue("Get order");
  });

  test("shows a hidden value for a secret and never the secret", async ({
    page,
  }) => {
    await runFailingCheck(page, {
      path: "response.body.password",
      expected: "Rose",
      body: { password: "hunter2" },
      sentence:
        "body.password: the values differ. They are hidden because they can be secret.",
    });

    await expect(
      page.getByText(
        "body.password: the values differ. They are hidden because they can be secret.",
      ),
    ).toBeVisible();
    await expect(page.locator("body")).not.toContainText("hunter2");

    await openEditor(page);
    await expect(
      page
        .getByRole("dialog")
        .getByText(
          "body.password: the values differ. They are hidden because they can be secret.",
        ),
    ).toBeVisible();
    await expect(page.locator("body")).not.toContainText("hunter2");
  });
});
