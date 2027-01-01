import { expect, test } from "@playwright/test";
import {
  DESKTOP_WORKFLOW,
  DESKTOP_WORKSPACE,
  installDesktopIpc,
} from "./fixtures/desktop";

const WORKFLOW_ID = "wf-left-out";
const WORKFLOW = {
  ...DESKTOP_WORKFLOW,
  workflowId: WORKFLOW_ID,
  name: "Garden",
  nodes: [
    {
      nodeId: "start-1",
      type: "start",
      label: "Start",
      position: { x: 80, y: 140 },
      config: {},
    },
    {
      nodeId: "end-1",
      type: "end",
      label: "End",
      position: { x: 560, y: 140 },
      config: {},
    },
    {
      nodeId: "request-1",
      type: "http-request",
      label: "GET request",
      position: { x: 320, y: 320 },
      config: {
        method: "GET",
        url: "https://api.example.com/garden",
        continueOnFail: false,
      },
    },
  ],
  edges: [
    {
      edgeId: "line-start-end",
      source: "start-1",
      target: "end-1",
      sourceHandle: null,
      targetHandle: null,
      label: null,
    },
  ],
} as const;

test("a request beside the line is connected from the dialog and then runs", async ({
  page,
}) => {
  await installDesktopIpc(page, {
    workflow: WORKFLOW,
    storage: { "apiweave:v1:autoSaveEnabled": "false" },
  });
  await page.addInitScript(
    ({ workflow, workspace }) => {
      const bridge = (
        window as unknown as {
          __APIWEAVE_IPC__: {
            invoke: (
              domain: string,
              action: string,
              payload: unknown,
            ) => Promise<{ ok: boolean; data?: unknown }>;
            onRunProgress: (
              runId: string,
              callback: (event: unknown) => void,
            ) => () => void;
          };
        }
      ).__APIWEAVE_IPC__;
      const baseInvoke = bridge.invoke.bind(bridge);
      const ok = (data: unknown) => ({ ok: true as const, data });
      let current: Record<string, unknown> = { ...workflow };
      const runs: unknown[] = [];
      const routes: Record<string, (payload: unknown) => { ok: true; data: unknown }> = {
        "workflows.get": () => ok(current),
        "workflows.update": (payload) => {
          const rest = { ...(payload as Record<string, unknown>) };
          delete rest["expectedRevision"];
          delete rest["workspaceId"];
          delete rest["workflowId"];
          current = {
            ...current,
            ...rest,
            rev: Number(current["rev"] ?? 0) + 1,
          };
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
        "runs.create": (payload) => {
          runs.push(payload);
          (window as unknown as { __RUNS__?: unknown[] }).__RUNS__ = runs;
          return ok({ runId: "run-connected-1", iteration: null });
        },
        "runs.history": () => ok({ items: [], nextCursor: null }),
      };
      bridge.invoke = async (domain, action, payload) => {
        const route = routes[`${domain}.${action}`];
        return route ? route(payload) : baseInvoke(domain, action, payload);
      };
      bridge.onRunProgress = () => () => undefined;
    },
    { workflow: WORKFLOW, workspace: DESKTOP_WORKSPACE },
  );

  await page.goto(
    `/#/${DESKTOP_WORKSPACE.slug}/workflows/${WORKFLOW_ID}`,
    { waitUntil: "domcontentloaded" },
  );
  const entry = page.getByRole("button", { name: /Garden/ }).first();
  await entry.waitFor({ state: "visible", timeout: 30_000 });
  await entry.click();
  await page.waitForSelector(".react-flow__node", { timeout: 30_000 });

  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
  await page.getByRole("button", { name: "Run", exact: true }).click();

  await expect(
    page.getByRole("heading", { name: "Nothing will be sent" }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "“GET request” is not connected to Start. Connect it, then press Run again.",
    ),
  ).toBeVisible();
  const created = await page.evaluate(
    () => (window as unknown as { __RUNS__?: unknown[] }).__RUNS__?.length ?? 0,
  );
  expect(created).toBe(0);

  await page.getByRole("button", { name: "Connect it" }).click();
  await expect(
    page.getByRole("heading", { name: "Nothing will be sent" }),
  ).not.toBeVisible();
  await expect(page.locator(".react-flow__edge")).toHaveCount(2);

  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as { __RUNS__?: unknown[] }).__RUNS__?.length ?? 0,
      ),
    )
    .toBe(1);
});
