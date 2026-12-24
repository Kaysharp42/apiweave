import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import type { RunFilm } from "@shared/types/RunFilm";
import { DESKTOP_WORKSPACE } from "./fixtures/desktop";

/**
 * The Runs tab beside the canvas.
 *
 * The fixture is a three-node checkout graph with one finished failed run, and
 * a run stream the test drives by hand for the live cases. The assertions are
 * about the panel and the canvas agreeing: selecting a run paints it, a
 * waterfall row frames its node, and a live run reaches the list without
 * reopening anything.
 */

const WORKFLOW_ID = "wf-runs-panel";
const FINISHED_RUN_ID = "run-panel-finished";
const LIVE_RUN_ID = "run-panel-live";

const httpConfig = (method: string, url: string) => ({
  method,
  url,
  queryParams: [],
  headers: [{ key: "Content-Type", value: "application/json" }],
  cookies: [],
  bodyType: "json",
  body: "",
  timeout: 30,
  followRedirects: true,
  sslVerify: true,
  continueOnFail: false,
});

const WORKFLOW = {
  workflowId: WORKFLOW_ID,
  workspaceId: DESKTOP_WORKSPACE.workspaceId,
  name: "Runs panel checkout",
  description: "Runs tab fixture",
  nodes: [
    { nodeId: "start-1", type: "start", label: "Start", position: { x: 0, y: 220 }, config: {} },
    {
      nodeId: "login",
      type: "http-request",
      label: "Login",
      position: { x: 220, y: 200 },
      config: httpConfig("POST", "https://api.shop.dev/auth/login"),
    },
    {
      nodeId: "assert-token",
      type: "assertion",
      label: "Token issued",
      position: { x: 520, y: 200 },
      config: {
        assertions: [
          { source: "status", operator: "equals", path: "", expectedValue: "200" },
          { source: "prev", operator: "exists", path: "body.accessToken", expectedValue: "" },
        ],
      },
    },
  ],
  edges: [
    { edgeId: "e1", source: "start-1", target: "login", sourceHandle: null, targetHandle: null, label: null },
    { edgeId: "e2", source: "login", target: "assert-token", sourceHandle: null, targetHandle: null, label: null },
  ],
  variables: {},
  tags: [],
  collectionId: null,
  selectedEnvironmentId: null,
  nodeTemplates: [],
  rev: 0,
  createdAt: "2026-07-20T00:00:00.000Z",
  updatedAt: "2026-07-20T00:00:00.000Z",
} as const;

const FINISHED_RESULTS = [
  {
    nodeId: "login",
    status: "passed",
    duration: 120,
    startedAt: "2026-07-20T00:00:00.000Z",
    completedAt: "2026-07-20T00:00:00.120Z",
    response: {},
  },
  {
    nodeId: "assert-token",
    status: "failed",
    duration: 0,
    startedAt: "2026-07-20T00:00:00.120Z",
    completedAt: "2026-07-20T00:00:00.220Z",
    response: {},
    error: null,
    assertions: [
      {
        ruleIndex: 0,
        source: "status",
        path: "",
        operator: "equals",
        sourceNodeId: "login",
        expectedState: "literal",
        expectedType: "number",
        actualState: "present",
        actualType: "number",
        outcome: "pass",
        reasonCode: "passed",
      },
      {
        ruleIndex: 1,
        source: "prev",
        path: "body.accessToken",
        operator: "exists",
        sourceNodeId: "login",
        expectedState: "not-required",
        expectedType: null,
        actualState: "missing",
        actualType: null,
        outcome: "fail",
        reasonCode: "comparison-failed",
      },
    ],
  },
] as const;

interface RunEvent {
  kind: string;
  runId?: string;
  nodeId?: string;
  status?: string;
  statusCode?: number;
  error?: string;
}

declare global {
  interface Window {
    __EMIT_RUN__?: (event: RunEvent) => void;
  }
}

/** The desktop IPC mock, plus a run stream and a mutable live run. */
async function installRunsIpc(
  page: Page,
  options: { adoptionLookupDelayMs?: number; alreadyRunning?: boolean; film?: RunFilm } = {},
): Promise<void> {
  await page.addInitScript(
    ({ workflow, workspace, finishedResults, adoptionLookupDelayMs, alreadyRunning, film }) => {
      const listeners: { runId: string; callback: (event: unknown) => void }[] =
        [];
      const startedListeners: ((event: unknown) => void)[] = [];
      const ok = (data: unknown) => ({ ok: true as const, data });

      let liveStatus: "running" | "failed" = "running";
      // A run started elsewhere (an agent) is already in flight at mount.
      let startedRun = alreadyRunning;
      const liveResults: unknown[] = [];

      const makeSummary = (
        runId: string,
        status: "running" | "failed",
        createdAt: string,
      ) => ({
        runId,
        workspaceId: workspace.workspaceId,
        workflowId: (workflow as { workflowId: string }).workflowId,
        status,
        trigger: "manual",
        startedAt: createdAt,
        completedAt: status === "failed" ? createdAt : null,
        duration: status === "failed" ? 220 : null,
        failedNodes: status === "failed" ? ["assert-token"] : [],
        failedNodeCount: status === "failed" ? 1 : 0,
        nodeCount: 2,
        iteration: null,
        resumeFromRunId: null,
        workflowRev: null,
        createdAt,
        updatedAt: createdAt,
      });

      const liveRun = () => ({
        runId: "run-panel-live",
        workspaceId: workspace.workspaceId,
        workflowId: (workflow as { workflowId: string }).workflowId,
        status: liveStatus,
        trigger: "manual",
        variables: {},
        results: liveResults,
        nodeStatuses: {},
        rev: 1,
        createdAt: "2026-07-20T00:01:00.000Z",
        updatedAt: "2026-07-20T00:01:00.000Z",
        startedAt: "2026-07-20T00:01:00.000Z",
        completedAt: liveStatus === "failed" ? "2026-07-20T00:01:01.000Z" : null,
        duration: liveStatus === "failed" ? 1000 : null,
        resolvedSecrets: [],
        failedNodes: [],
      });

      const finishedRun = () => ({
        runId: "run-panel-finished",
        workspaceId: workspace.workspaceId,
        workflowId: (workflow as { workflowId: string }).workflowId,
        status: "failed",
        trigger: "manual",
        variables: {},
        results: finishedResults,
        nodeStatuses: {},
        rev: 1,
        createdAt: "2026-07-20T00:00:00.000Z",
        updatedAt: "2026-07-20T00:00:00.220Z",
        startedAt: "2026-07-20T00:00:00.000Z",
        completedAt: "2026-07-20T00:00:00.220Z",
        duration: 220,
        resolvedSecrets: [],
        failedNodes: ["assert-token"],
      });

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
      type Route = (input?: unknown) => { ok: true; data: unknown };
      type HistoryQuery = { readonly limit?: number; readonly status?: string };
      const asQuery = (input: unknown): HistoryQuery =>
        (input ?? {}) as HistoryQuery;
      const historyPage = (
        items: ReturnType<typeof makeSummary>[],
        query: HistoryQuery,
      ) => ({
        items: items
          .filter(
            (item) => query.status === undefined || item.status === query.status,
          )
          .slice(0, query.limit),
        nextCursor: null,
      });
      const routes: Record<string, Route> = {
        "workspaces.list": () => ok([workspace]),
        "workflows.list": () => ok({ items: [workflow], total: 1 }),
        "workflows.listItems": () =>
          ok({ items: [toItem(workflow as { readonly [key: string]: unknown })], total: 1 }),
        "workflows.get": () => ok(workflow),
        "workflows.update": () => ok(workflow),
        "runs.checkInputs": () =>
          ok({
            workspaceId: workspace.workspaceId,
            workflowId: (workflow as { workflowId: string }).workflowId,
            workflowName: (workflow as { name: string }).name,
            environment: null,
            missing: [],
          }),
        "runs.create": () => ok({ runId: "run-panel-live", iteration: null }),
        "runs.get": (input) =>
          ok(
            (input as { runId?: string } | undefined)?.runId === "run-panel-live"
              ? liveRun()
              : finishedRun(),
          ),
        "runs.history": (input) =>
          ok(
            historyPage(
              [
                makeSummary("run-panel-live", liveStatus, "2026-07-20T00:01:00.000Z"),
                makeSummary("run-panel-finished", "failed", "2026-07-20T00:00:00.000Z"),
              ],
              asQuery(input),
            ),
          ),
        "runs.film": () => ok(film),
        "secrets.list": () => ok([]),
        "environments.list": () => ok({ items: [], total: 0 }),
      };

      window.__APIWEAVE_IPC__ = {
        invoke: async (domain: string, action: string, input?: unknown) => {
          const query = asQuery(input);
          // The history shows only the finished run until a run starts; after
          // that the live run's row leads the list.
          if (`${domain}.${action}` === "runs.history" && !startedRun) {
            return ok(
              historyPage(
                [
                  makeSummary("run-panel-finished", "failed", "2026-07-20T00:00:00.000Z"),
                ],
                query,
              ),
            );
          }
          if (`${domain}.${action}` === "runs.create") {
            startedRun = true;
            for (const listener of [...startedListeners]) {
              listener({
                runId: "run-panel-live",
                workspaceId: workspace.workspaceId,
                workflowId: (workflow as { workflowId: string }).workflowId,
                iteration: null,
              });
            }
          }
          if (
            `${domain}.${action}` === "runs.history" &&
            adoptionLookupDelayMs !== undefined &&
            query.limit === 1 &&
            query.status === undefined
          ) {
            await new Promise((resolve) =>
              setTimeout(resolve, adoptionLookupDelayMs),
            );
          }
          const route = routes[`${domain}.${action}`];
          if (route) return route(input);
          if (action.startsWith("list")) return ok({ items: [], total: 0 });
          return {
            ok: false as const,
            error: {
              code: "not_found" as const,
              message: `Unhandled ${domain}.${action}`,
            },
          };
        },
        onRunProgress: (runId: string, callback: (event: unknown) => void) => {
          listeners.push({ runId, callback });
          return () => {
            const index = listeners.findIndex(
              (entry) => entry.callback === callback,
            );
            if (index >= 0) listeners.splice(index, 1);
          };
        },
        onRunStarted: (callback: (event: unknown) => void) => {
          startedListeners.push(callback);
          return () => {
            const index = startedListeners.indexOf(callback);
            if (index >= 0) startedListeners.splice(index, 1);
          };
        },
      };

      window.__EMIT_RUN__ = (event) => {
        if (event.kind === "run.finished") liveStatus = "failed";
        if (event.kind === "node.status" && event.nodeId) {
          liveResults.push({
            nodeId: event.nodeId,
            status: event.status,
            duration: 100,
            startedAt: "2026-07-20T00:01:00.000Z",
            completedAt: "2026-07-20T00:01:00.100Z",
            response: {},
          });
        }
        for (const entry of [...listeners]) {
          if (entry.runId === (event.runId ?? "run-panel-live")) {
            entry.callback({ ...event, seq: 1, ts: "2026-07-20T00:01:00.000Z" });
          }
        }
      };

    },
    {
      workflow: WORKFLOW,
      workspace: DESKTOP_WORKSPACE,
      finishedResults: FINISHED_RESULTS,
      adoptionLookupDelayMs: options.adoptionLookupDelayMs,
      alreadyRunning: options.alreadyRunning ?? false,
      film: options.film ?? FILM,
    },
  );
}

async function openCanvas(page: Page): Promise<void> {
  await page.goto(
    `/#/${DESKTOP_WORKSPACE.slug}/workflows/${WORKFLOW_ID}`,
    { waitUntil: "domcontentloaded" },
  );
  const entry = page
    .getByRole("button", { name: /Runs panel checkout/ })
    .first();
  await entry.waitFor({ state: "visible", timeout: 30_000 });
  await entry.click();
  await page.waitForSelector(".react-flow__node", { timeout: 30_000 });
  await page.waitForTimeout(700);
}

async function openRunsTab(page: Page): Promise<void> {
  const show = page.getByRole("button", { name: "Show panel" });
  if (await show.count()) await show.click();
  const runsTab = page.getByRole("tab", { name: "Runs", exact: true });
  await runsTab.waitFor({ state: "visible" });
  await runsTab.click();
  await page.getByRole("list", { name: "Run history" }).waitFor();
}

async function emitRun(page: Page, events: RunEvent[]): Promise<void> {
  await page.evaluate((batch) => {
    for (const event of batch) window.__EMIT_RUN__?.(event);
  }, events);
  await page.waitForTimeout(700);
}

/** What `runs.film` answers for the finished run. */
const FILM = {
  id: FINISHED_RUN_ID,
  title: WORKFLOW.name,
  project: null,
  parts: [
    {
      workflowId: WORKFLOW_ID,
      name: WORKFLOW.name,
      runId: FINISHED_RUN_ID,
      outcome: "failed",
      note: "Token issued: 1 check failed",
    },
  ],
  environmentName: "staging",
  status: "failed",
  startedAt: "2026-07-20T00:00:00.000Z",
  durationMs: 220,
  steps: [
    {
      id: "1",
      part: 0,
      nodeId: "login",
      name: "Login",
      type: "http-request",
      outcome: "passed",
      durationMs: 120,
      chapter: null,
      caption: "Login · POST /auth/login · 200 in 120 ms",
      request: { method: "POST", host: "api.shop.dev", path: "/auth/login" },
      statusCode: 200,
      statusText: "OK",
      attempts: 1,
      page: null,
      checks: [],
      saved: [],
      note: null,
      screenshotId: null,
      footageId: null,
    },
    {
      id: "2",
      part: 0,
      nodeId: "assert-token",
      name: "Token issued",
      type: "assertion",
      outcome: "failed",
      durationMs: 0,
      chapter: null,
      caption: "Token issued · 1 of 2 checks passed",
      request: null,
      statusCode: null,
      statusText: null,
      attempts: 1,
      page: null,
      checks: [
        { text: "status equals 200", outcome: "passed" },
        { text: "accessToken is present", outcome: "failed", received: "nothing" },
      ],
      saved: [],
      note: "1 check failed",
      screenshotId: null,
      footageId: null,
    },
  ],
  note: null,
  versionKept: true,
} satisfies RunFilm;

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

async function scan(page: Page, context: string): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(WCAG_TAGS)
    .exclude("[data-headlessui-focus-guard]")
    .analyze();
  const blocking = results.violations.filter(
    (violation) =>
      violation.impact === "serious" || violation.impact === "critical",
  );
  expect(
    blocking,
    `${context} has serious or critical WCAG 2.1 AA violations: ${blocking
      .map((violation) => violation.id)
      .join(", ")}`,
  ).toEqual([]);
}

test.describe("Runs tab", () => {
  test("selecting a run paints it and shows its timeline beside the canvas", async ({
    page,
  }) => {
    await installRunsIpc(page);
    await openCanvas(page);
    await openRunsTab(page);

    await scan(page, "Runs tab, list view");

    const node = page.locator('.react-flow__node[data-id="assert-token"]');
    await expect(node).not.toContainText("1 failed");

    await page.getByRole("list", { name: "Run history" })
      .getByRole("listitem")
      .first()
      .getByRole("button")
      .first()
      .click();

    await expect(
      node.locator(".rounded-node-chip").filter({ hasText: "1 failed" }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("button", { name: "All runs" })).toBeVisible();
    const runs = page.getByRole("region", { name: "Runs" });
    await expect(runs.getByRole("heading", { level: 2 })).toBeVisible();
    const failedFigure = runs
      .locator("p")
      .filter({ hasText: /^Failed$/ })
      .locator("..");
    await expect(failedFigure).toContainText("1");
    await expect(runs.getByText("Waterfall")).toBeVisible();

    await scan(page, "Runs tab, run view");
  });

  test("a waterfall row frames its node on the canvas", async ({ page }) => {
    await installRunsIpc(page);
    await openCanvas(page);
    await openRunsTab(page);

    await page.getByRole("list", { name: "Run history" })
      .getByRole("listitem")
      .first()
      .getByRole("button")
      .first()
      .click();
    await expect(page.getByRole("button", { name: "All runs" })).toBeVisible();

    await page.getByRole("button", { name: /Token issued/ }).click();

    const selected = page.locator(
      '.react-flow__node.selected[data-id="assert-token"]',
    );
    await expect(selected).toBeVisible({ timeout: 15_000 });
    await expect(selected).toBeInViewport();
  });

  test("a run can be watched, and its failed step shown on the canvas", async ({ page }) => {
    await installRunsIpc(page);
    await openCanvas(page);
    await openRunsTab(page);

    await page.getByRole("button", { name: /More actions for run/ }).first().click();
    await page.getByRole("menuitem", { name: "Watch" }).click();

    const dialog = page.getByRole("dialog", { name: /Watch run/ });
    const picture = dialog.getByRole("img");
    await expect(picture).toHaveAccessibleName(/POST \/auth\/login/);
    await dialog.getByRole("button", { name: "Pause" }).click();
    await dialog.getByRole("button", { name: "Next step" }).click();
    await expect(picture).toHaveAccessibleName(/1 of 2 checks passed/);
    await scan(page, "Watch dialog");

    const [file] = await Promise.all([
      page.waitForEvent("download"),
      dialog.getByRole("button", { name: "Save video" }).click(),
    ]);
    expect(file.suggestedFilename()).toMatch(new RegExp(`^apiweave-run-${FINISHED_RUN_ID}\\.(mp4|webm)$`));
    await expect(dialog.getByRole("button", { name: "Save video" })).toBeVisible();

    await dialog.getByRole("button", { name: "Show on canvas" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('.react-flow__node.selected[data-id="assert-token"]')).toBeInViewport();
  });

  test("the panel has no horizontal overflow at its 280px minimum", async ({
    page,
  }) => {
    await installRunsIpc(page);
    await openCanvas(page);
    await openRunsTab(page);

    // Select a run so the widest body (the figures and the waterfall) is shown.
    await page.getByRole("list", { name: "Run history" })
      .getByRole("listitem")
      .first()
      .getByRole("button")
      .first()
      .click();
    await expect(page.getByRole("button", { name: "All runs" })).toBeVisible();

    const sash = page.locator('[role="tabpanel"] .sash').first();
    const box = await sash.boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(
        box.x + box.width / 2 + 120,
        box.y + box.height / 2,
        { steps: 8 },
      );
      await page.mouse.up();
    }
    await page.waitForTimeout(300);

    const overflow = await page
      .getByRole("region", { name: "Runs" })
      .evaluate((element) => ({
        clientWidth: element.clientWidth,
        scrollWidth: element.scrollWidth,
      }));
    expect(overflow.clientWidth).toBeLessThanOrEqual(280);
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);
  });

  test("a live run appears in the list as Running, then Failed", async ({
    page,
  }) => {
    await installRunsIpc(page);
    await openCanvas(page);
    await openRunsTab(page);

    // The finished run is the only row before a run starts.
    await expect(
      page.getByRole("list", { name: "Run history" }).getByRole("listitem"),
    ).toHaveCount(1);

    await page.getByRole("button", { name: "Run", exact: true }).click();

    const liveRow = page
      .getByRole("list", { name: "Run history" })
      .getByRole("listitem")
      .first();
    await expect(liveRow).toContainText("Running", { timeout: 15_000 });

    await emitRun(page, [
      { kind: "node.status", nodeId: "login", status: "passed" },
      { kind: "node.status", nodeId: "assert-token", status: "failed" },
      {
        kind: "run.finished",
        runId: LIVE_RUN_ID,
        status: "failed",
      },
    ]);

    await expect(liveRow).toContainText("Failed", { timeout: 15_000 });
  });

  test("a select before the canvas adopts a run already in flight never paints the requested run", async ({
    page,
  }) => {
    // An agent's run is in flight when the canvas mounts, and the canvas's
    // mount-time `runs.history` is slow, as it is on a cold store. Loading
    // the selected run before that check settles would paint the record and
    // then have the adopted live run overwrite it.
    await installRunsIpc(page, { adoptionLookupDelayMs: 4000, alreadyRunning: true });
    // The paint is overwritten within seconds, so a retrying assertion would
    // wait it out; latch the first sight of the record's failure chip instead.
    await page.addInitScript(() => {
      const flags = window as unknown as { __RECORD_PAINTED__?: boolean };
      new MutationObserver(() => {
        const chip = document.querySelector(
          '.react-flow__node[data-id="assert-token"] [data-node-chips]',
        );
        if (chip?.textContent?.includes("1 failed")) {
          flags.__RECORD_PAINTED__ = true;
        }
      }).observe(document, { childList: true, subtree: true });
    });
    const recordPainted = () =>
      page.evaluate(
        () =>
          (window as unknown as { __RECORD_PAINTED__?: boolean })
            .__RECORD_PAINTED__ === true,
      );
    await openCanvas(page);
    await openRunsTab(page);

    const list = page.getByRole("list", { name: "Run history" });
    await list.getByRole("listitem").nth(1).getByRole("button").first().click();
    await expect(page.getByRole("button", { name: "All runs" })).toBeVisible();

    // The view shows the run; the canvas waits for its in-progress check.
    await expect(page.getByText("Waterfall")).toBeVisible();

    // The check settles and adopts the live run; the view keeps the request.
    const notice = page.getByText(
      "The canvas is showing the live run. This run is shown here only.",
    );
    await expect(notice).toBeVisible({ timeout: 10_000 });
    expect(await recordPainted()).toBe(false);
    await expect(
      page.getByRole("button", { name: "More actions for run run-pane" }),
    ).toBeVisible();
  });

  test("the run view follows a live run and settles when it ends", async ({
    page,
  }) => {
    await installRunsIpc(page);
    await openCanvas(page);
    await openRunsTab(page);

    await page.getByRole("button", { name: "Run", exact: true }).click();
    const list = page.getByRole("list", { name: "Run history" });
    await expect(list.getByRole("listitem").first()).toContainText("Running", {
      timeout: 15_000,
    });

    // Open the live run's own view: it keeps following that run as it settles.
    await list.getByRole("listitem").first().getByRole("button").first().click();
    await expect(page.getByRole("button", { name: "All runs" })).toBeVisible();

    const runs = page.getByRole("region", { name: "Runs" });
    await expect(runs.getByText("Running", { exact: true }).last()).toBeVisible();
    await expect(
      runs.getByText("Waiting for the first node to finish…"),
    ).toBeVisible();
    // The header and the figures agree on one dash while there is no duration.
    await expect(runs.getByText("—", { exact: true })).toHaveCount(1);
    await expect(runs.getByText("--", { exact: true })).toHaveCount(0);

    await emitRun(page, [
      { kind: "node.status", nodeId: "login", status: "passed" },
      { kind: "node.status", nodeId: "assert-token", status: "failed" },
      { kind: "run.finished", runId: LIVE_RUN_ID, status: "failed" },
    ]);

    await expect(runs.getByText("Failed", { exact: true }).last()).toBeVisible({
      timeout: 15_000,
    });
  });

  test("a run read during a live run offers to load it after the run ends", async ({
    page,
  }) => {
    await installRunsIpc(page);
    await openCanvas(page);
    await openRunsTab(page);

    await page.getByRole("button", { name: "Run", exact: true }).click();
    const list = page.getByRole("list", { name: "Run history" });
    await expect(list.getByRole("listitem").first()).toContainText("Running", {
      timeout: 15_000,
    });

    // Read the recorded run while the live one owns the canvas.
    await list.getByRole("listitem").nth(1).getByRole("button").first().click();
    await expect(
      page.getByText(
        "The canvas is showing the live run. This run is shown here only.",
      ),
    ).toBeVisible();

    await emitRun(page, [
      { kind: "node.status", nodeId: "login", status: "passed" },
      { kind: "node.status", nodeId: "assert-token", status: "failed" },
      { kind: "run.finished", runId: LIVE_RUN_ID, status: "failed" },
    ]);

    await expect(
      page.getByText(
        "The canvas shows the latest run. Select this run again to load it.",
      ),
    ).toBeVisible({ timeout: 15_000 });

    // A second select loads it onto the canvas.
    await page.getByRole("button", { name: "All runs" }).click();
    await list.getByRole("listitem").nth(1).getByRole("button").first().click();
    await expect(
      page.getByText(
        "The canvas shows the latest run. Select this run again to load it.",
      ),
    ).toHaveCount(0);
    const node = page.locator('.react-flow__node[data-id="assert-token"]');
    await expect(
      node.locator(".rounded-node-chip").filter({ hasText: "1 failed" }),
    ).toBeVisible({ timeout: 15_000 });
  });

  test("a rerun from the run view switches the view to the new run", async ({
    page,
  }) => {
    await installRunsIpc(page);
    await openCanvas(page);
    await openRunsTab(page);

    const list = page.getByRole("list", { name: "Run history" });
    await list.getByRole("listitem").first().getByRole("button").first().click();
    await expect(page.getByRole("button", { name: "All runs" })).toBeVisible();

    await page
      .getByRole("button", {
        name: "Rerun the failed branches of run run-panel-finished",
      })
      .click();

    // The view moves to the live rerun as it starts: a run with no results
    // yet shows the waiting line, not the failed run's waterfall.
    const runs = page.getByRole("region", { name: "Runs" });
    await expect(
      runs.getByText("Waiting for the first node to finish…"),
    ).toBeVisible({ timeout: 15_000 });
    await expect(
      runs.getByText("Running", { exact: true }).last(),
    ).toBeVisible();
    await expect(runs.getByText("Waterfall")).toHaveCount(0);
    await expect(
      runs.getByText(
        "The canvas is showing the live run. This run is shown here only.",
      ),
    ).toHaveCount(0);

    // It stays on the rerun through to its finish.
    await emitRun(page, [
      { kind: "node.status", nodeId: "login", status: "passed" },
      { kind: "node.status", nodeId: "assert-token", status: "failed" },
      { kind: "run.finished", runId: LIVE_RUN_ID, status: "failed" },
    ]);
    await expect(runs.getByText("Failed", { exact: true }).last()).toBeVisible({
      timeout: 15_000,
    });
    await expect(
      runs.getByRole("button", {
        name: `Rerun the failed branches of run ${LIVE_RUN_ID}`,
      }),
    ).toBeVisible();
  });
});
