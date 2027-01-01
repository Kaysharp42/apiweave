import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import {
  DESKTOP_WORKFLOW,
  DESKTOP_WORKSPACE,
  captureEvidence,
  installDesktopIpc,
  navigateDesktop,
} from "./fixtures/desktop";

/**
 * Home: a workspace's recent runs by project and workflow.
 *
 * The fixture is the page as a user meets it on a bad afternoon: Checkout has
 * a workflow that started failing after a long run of passes, and a project run
 * that stopped there and never reached the workflow after it; Catalog is all
 * passing. Times are relative to now, so the strip's clock labels stay sane.
 */

const HOUR = 3_600_000;
const ago = (ms: number): string => new Date(Date.now() - ms).toISOString();

const environment = (environmentId: string, name: string) => ({
  environmentId,
  workspaceId: DESKTOP_WORKSPACE.workspaceId,
  name,
  description: null,
  variables: {},
  isDefault: environmentId === "env-staging",
  baseEnvironmentId: null,
  rev: 0,
  createdAt: "2026-07-20T00:00:00.000Z",
  updatedAt: "2026-07-20T00:00:00.000Z",
});

interface MarkSeed {
  readonly status: "completed" | "failed" | "running" | "skipped";
  readonly at: string;
  readonly runId: string | null;
  readonly failureMessage?: string;
  readonly startedBy?: unknown;
  readonly durationMs?: number | null;
}

const mark = ({ status, at, runId, failureMessage, startedBy, durationMs }: MarkSeed) => ({
  runId,
  projectRunId: status === "skipped" ? "pr-1" : null,
  status,
  at,
  durationMs: status === "skipped" ? null : durationMs === undefined ? 1100 : durationMs,
  environmentId: "env-staging",
  startedBy: startedBy ?? { kind: "user" },
  failureMessage: failureMessage ?? null,
  workflowRev: 12,
  iterationCount: 1,
});

/** A pass's duration with a little natural jitter around `usual`, so bars are not all one height. */
const jitter = (usual: number, index: number): number => Math.round(usual * (0.85 + ((index * 37) % 11) * 0.03));

/** `count` passes an hour apart, oldest first, ending `endAgo` ms ago; `took` sets each one's duration. */
function passes(count: number, endAgo: number, prefix: string, took: (index: number) => number = (index) => jitter(1100, index)) {
  return Array.from({ length: count }, (_, index) =>
    mark({ status: "completed", at: ago(endAgo + (count - 1 - index) * HOUR), runId: `${prefix}-${index}`, durationMs: took(index) }),
  );
}

const FAILURE = "POST /orders → 500, expected 201";

const steadyPace = {
  usualMs: 1100,
  recentMs: 1100,
  slower: false,
  slowerSince: null,
  failingSince: null,
  flips: 0,
  flaky: false,
};

const NEVER_RUN_PACE = {
  usualMs: null,
  recentMs: null,
  slower: false,
  slowerSince: null,
  failingSince: null,
  flips: 0,
  flaky: false,
};

const OVERVIEW = {
  workspaceId: DESKTOP_WORKSPACE.workspaceId,
  environmentId: "env-staging",
  runsPerWorkflow: 30,
  groups: [
    {
      projectId: "p-checkout",
      name: "Checkout smoke",
      lastRunAt: ago(0.1 * HOUR),
      marks: [
        ...Array.from({ length: 20 }, (_, index) => ({
          ...mark({ status: "completed", at: ago((22 - index) * HOUR), runId: null }),
          projectRunId: `pr-old-${index}`,
          durationMs: 11_400,
        })),
        { ...mark({ status: "failed", at: ago(1.2 * HOUR), runId: null }), projectRunId: "pr-1", durationMs: 4_900 },
      ],
      latestProjectRun: {
        projectRunId: "pr-1",
        projectId: "p-checkout",
        workspaceId: DESKTOP_WORKSPACE.workspaceId,
        environmentId: "env-staging",
        status: "failed",
        startedAt: ago(1.2 * HOUR),
        finishedAt: ago(1.19 * HOUR),
        items: [
          { workflowId: "wf-login", workflowName: "Login → refresh token", continueOnFail: false, runId: "r1", status: "completed", durationMs: 450 },
          { workflowId: "wf-order", workflowName: "Create order", continueOnFail: false, runId: "r2", status: "failed", durationMs: 1830 },
          { workflowId: "wf-refund", workflowName: "Refund partial payment", continueOnFail: false, runId: null, status: "skipped", durationMs: null },
        ],
      },
      workflows: [
        {
          workflowId: "wf-order",
          name: "Create order",
          lastRunAt: ago(0.1 * HOUR),
          marks: [
            ...passes(25, 3 * HOUR, "order"),
            ...[2, 1.2, 0.6, 0.1].map((hours, index) =>
              mark({
                status: "failed",
                at: ago(hours * HOUR),
                runId: `order-failed-${index}`,
                failureMessage: FAILURE,
                durationMs: 1860,
                startedBy: index === 3 ? { kind: "agent", name: "claude-code" } : index === 1 ? { kind: "project", projectRunId: "pr-1" } : { kind: "user" },
              }),
            ),
          ],
          pace: { ...steadyPace, failingSince: ago(2 * HOUR), flips: 1 },
        },
        {
          workflowId: "wf-login",
          name: "Login → refresh token",
          lastRunAt: ago(0.05 * HOUR),
          // The last five passes took about 1.5× their usual 1.1 s, from 4.2 hours ago on.
          marks: [
            ...passes(29, 0.2 * HOUR, "login", (index) => jitter(index >= 24 ? 1700 : 1100, index)),
            mark({ status: "running", at: ago(0.05 * HOUR), runId: "login-live", durationMs: null }),
          ],
          pace: { ...steadyPace, recentMs: 1650, slower: true, slowerSince: ago(4.25 * HOUR) },
        },
        {
          workflowId: "wf-refund",
          name: "Refund partial payment",
          lastRunAt: ago(3 * HOUR),
          marks: [...passes(18, 3 * HOUR, "refund"), mark({ status: "skipped", at: ago(1.2 * HOUR), runId: null })],
          pace: steadyPace,
        },
        { workflowId: "wf-cleanup", name: "Cleanup test data", lastRunAt: null, marks: [], pace: NEVER_RUN_PACE },
      ],
    },
    {
      projectId: "p-catalog",
      name: "Catalog contract",
      lastRunAt: ago(1.5 * HOUR),
      marks: [],
      latestProjectRun: null,
      workflows: [
        {
          workflowId: "wf-search",
          name: "Search catalog by facet",
          lastRunAt: ago(1.5 * HOUR),
          marks: passes(30, 1.5 * HOUR, "search"),
          pace: steadyPace,
        },
      ],
    },
    {
      projectId: null,
      name: null,
      lastRunAt: ago(6 * HOUR),
      marks: [],
      latestProjectRun: null,
      workflows: [
        {
          workflowId: DESKTOP_WORKFLOW.workflowId,
          name: DESKTOP_WORKFLOW.name,
          lastRunAt: ago(6 * HOUR),
          marks: passes(8, 6 * HOUR, "smoke"),
          pace: steadyPace,
        },
      ],
    },
  ],
};

const ORDER_MARKS = OVERVIEW.groups[0]!.workflows[0]!.marks;

/** Create order's three steps: a pass spends most of its time placing the order; a failure stops there. */
const orderSteps = (status: string) => [
  { nodeId: "n-login", status: "passed", durationMs: 320, order: 0, usualMs: 300 },
  { nodeId: "n-order", status: status === "failed" ? "failed" : "passed", durationMs: status === "failed" ? 1480 : 640, order: 1, usualMs: 620 },
  ...(status === "failed" ? [] : [{ nodeId: "n-verify", status: "passed", durationMs: 140, order: 2, usualMs: 140 }]),
];

/** The expanded row's detail: the overview's marks, their steps, and the edit made just before the failures began. */
const ORDER_DETAIL = {
  workspaceId: DESKTOP_WORKSPACE.workspaceId,
  workflowId: "wf-order",
  name: "Create order",
  environmentId: "env-staging",
  runsPerWorkflow: 30,
  marks: ORDER_MARKS,
  runs: ORDER_MARKS.map((seed) => ({ runId: seed.runId!, steps: orderSteps(seed.status) })),
  editMarkers: [
    {
      beforeRunId: "order-24",
      afterRunId: "order-failed-0",
      beforeRev: 12,
      afterRev: 13,
      source: "agent:claude-code",
      at: ago(2.3 * HOUR),
      approximate: false,
    },
  ],
  nodeLabels: { "n-login": "Log in", "n-order": "POST /orders", "n-verify": "Verify order" },
};

/** A failed run's full record, for the waterfall under the list. */
const failedRun = (failed: (typeof ORDER_MARKS)[number]) => ({
  runId: failed.runId,
  workspaceId: DESKTOP_WORKSPACE.workspaceId,
  workflowId: "wf-order",
  status: "failed",
  trigger: "manual",
  variables: {},
  results: [
    { nodeId: "n-login", status: "passed", duration: 320, startedAt: failed.at, completedAt: new Date(Date.parse(failed.at) + 320).toISOString() },
    {
      nodeId: "n-order",
      status: "failed",
      duration: 1480,
      startedAt: new Date(Date.parse(failed.at) + 320).toISOString(),
      completedAt: new Date(Date.parse(failed.at) + 1800).toISOString(),
      error: FAILURE,
    },
  ],
  nodeStatuses: {},
  rev: 1,
  createdAt: failed.at,
  updatedAt: failed.at,
  startedAt: failed.at,
  duration: 1860,
  resolvedSecrets: [],
});
const FAILED_RUNS = Object.fromEntries(ORDER_MARKS.filter((seed) => seed.status === "failed").map((seed) => [seed.runId!, failedRun(seed)]));

/**
 * The version Create order's passes ran (rev 12), kept just before claude-code's
 * edit: its request still pointed at /users, and it had a check step since removed.
 * The workflow now is the fixture's workflow.
 */
const KEPT_VERSION = {
  revisionId: "rev-12",
  workflowId: "wf-order",
  source: "agent:claude-code",
  workflowRev: 12,
  nodeCount: 3,
  edgeCount: 1,
  createdAt: ago(2.3 * HOUR),
};
const KEPT_SNAPSHOT = {
  name: DESKTOP_WORKFLOW.name,
  description: null,
  nodes: [
    DESKTOP_WORKFLOW.nodes[0],
    { ...DESKTOP_WORKFLOW.nodes[1], config: { ...DESKTOP_WORKFLOW.nodes[1].config, url: "https://api.example.com/v1/users", timeout: 10 } },
    { nodeId: "check-1", type: "assertion", label: "Check status", position: { x: 560, y: 140 }, config: {} },
  ],
  edges: DESKTOP_WORKFLOW.edges,
  variables: {},
  tags: ["smoke"],
  nodeTemplates: [],
};

/** Waits for every running transition and animation, so a capture shows a dialog as it rests rather than as it fades in. */
async function settleAnimations(page: Page): Promise<void> {
  // A spinner repeats for ever, so only the animations that end are waited for.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
        .map((animation) => animation.finished.catch(() => undefined)),
    ),
  );
}

/** Response times by API call: one that got slower, one that fails now and then, one steady. */
const SLOT_MS = 3 * HOUR;
const slots = (medians: readonly number[], lastAgo = 4 * HOUR) =>
  medians.map((medianMs, index) => ({ at: ago(lastAgo + (medians.length - 1 - index) * 5 * SLOT_MS), medianMs, count: 3 + (index % 4) }));

const OPERATIONS = {
  workspaceId: DESKTOP_WORKSPACE.workspaceId,
  environmentId: "env-staging",
  operations: [
    {
      method: "POST",
      path: "/orders",
      label: "POST /orders",
      workflows: [{ workflowId: "wf-order", name: "Create order", nodeIds: ["n-order"] }],
      environmentId: "env-staging",
      pace: { usualMs: 420, recentMs: 910, slower: true, slowerSince: ago(5 * HOUR) },
      latency: slots([400, 430, 390, 450, 410, 420, 440, 400, 700, 930, 900, 910]),
      calls: 148,
      failures: 6,
    },
    {
      method: "GET",
      path: "/users/{id}",
      label: "GET /users/{id}",
      workflows: [
        { workflowId: "wf-login", name: "Login → refresh token", nodeIds: ["n-1"] },
        { workflowId: "wf-order", name: "Create order", nodeIds: ["n-2"] },
        { workflowId: "wf-refund", name: "Refund partial payment", nodeIds: ["n-3"] },
        { workflowId: "wf-cleanup", name: "Cleanup test data", nodeIds: ["n-4"] },
      ],
      environmentId: "env-staging",
      pace: { usualMs: 120, recentMs: 118, slower: false, slowerSince: null },
      latency: slots([110, 125, 118, 122, 119, 130, 115, 121, 118, 117]),
      calls: 410,
      failures: 0,
    },
    {
      method: "DELETE",
      path: "/sessions/current",
      label: "DELETE /sessions/current",
      workflows: [{ workflowId: "wf-login", name: "Login → refresh token", nodeIds: ["n-5"] }],
      environmentId: "env-staging",
      pace: { usualMs: null, recentMs: 85, slower: false, slowerSince: null },
      latency: slots([85], HOUR),
      calls: 2,
      failures: 0,
    },
  ],
};

async function openOperations(page: Page, theme: "dark" | "light", runOperations: unknown = OPERATIONS): Promise<void> {
  await openHome(page, theme, runOperations);
  await page.getByRole("tab", { name: "By API call" }).click();
  await expect(page.getByRole("tabpanel", { name: "By API call" })).toBeVisible();
}

async function openHome(page: Page, theme: "dark" | "light" = "dark", runOperations: unknown = OPERATIONS, runOverview: unknown = OVERVIEW, orderDetail: unknown = ORDER_DETAIL): Promise<void> {
  await installDesktopIpc(page, {
    runOverview,
    runOperations,
    environments: [environment("env-dev", "dev"), environment("env-staging", "staging")],
    storage: { "apiweave:v1:themePreference": theme },
    runWorkflowDetails: { "wf-order": orderDetail },
    runs: FAILED_RUNS,
    workflowRevisions: [KEPT_VERSION],
    workflowRevision: { [KEPT_VERSION.revisionId]: { ...KEPT_VERSION, snapshot: KEPT_SNAPSHOT } },
  });
  await page.setViewportSize({ width: 1440, height: 960 });
  await navigateDesktop(page, "/personal/personal/home");
  await expect(page.getByRole("heading", { name: "1 workflow is failing on staging" })).toBeVisible();
}

/** Create order's newest failure with a reason far longer than any column, after an interrupted and a cancelled run. */
const LONG_FAILURE =
  "POST https://api.example.com/v1/orders → 500 Internal Server Error: expected status 201 but the gateway answered with {\"error\":\"upstream timeout while reserving stock for sku 48213-B in warehouse eu-west-2\",\"retryable\":false}";
const LONG_OVERVIEW = {
  ...OVERVIEW,
  groups: OVERVIEW.groups.map((group, index) =>
    index !== 0
      ? group
      : {
          ...group,
          workflows: group.workflows.map((workflow) =>
            workflow.workflowId !== "wf-order"
              ? workflow
              : {
                  ...workflow,
                  marks: [
                    ...workflow.marks.slice(0, -1),
                    { ...mark({ status: "completed", at: ago(0.4 * HOUR), runId: "order-interrupted" }), status: "interrupted" },
                    { ...mark({ status: "completed", at: ago(0.3 * HOUR), runId: "order-cancelled" }), status: "cancelled" },
                    { ...workflow.marks[workflow.marks.length - 1]!, failureMessage: LONG_FAILURE },
                  ],
                },
          ),
        },
  ),
};

const LONG_ORDER_MARKS = LONG_OVERVIEW.groups[0]!.workflows[0]!.marks;
const LONG_DETAIL = {
  ...ORDER_DETAIL,
  marks: LONG_ORDER_MARKS,
  runs: LONG_ORDER_MARKS.map((seed) => ({ runId: seed.runId!, steps: orderSteps(seed.status) })),
};

/** OVERVIEW plus a passing project of 300 workflows, Bulk check 1 the newest run and Bulk check 300 the oldest. */
const BULK_COUNT = 300;
const BULK_OVERVIEW = {
  ...OVERVIEW,
  groups: [
    ...OVERVIEW.groups,
    {
      projectId: "p-bulk",
      name: "Bulk",
      lastRunAt: ago(5 * HOUR),
      marks: [],
      latestProjectRun: null,
      workflows: Array.from({ length: BULK_COUNT }, (_, index) => ({
        workflowId: `wf-bulk-${index + 1}`,
        name: `Bulk check ${index + 1}`,
        lastRunAt: ago(5 * HOUR + index * 60_000),
        marks: passes(30, 5 * HOUR + index * 60_000, `bulk-${index + 1}`),
        pace: steadyPace,
      })),
    },
  ],
};

/**
 * A real workspace's shape: long project and workflow names, most projects
 * never run, and only a few workflows with changes. The columns must size to
 * this, not to a strip that is mostly empty.
 */
const LONG_NAMES = [
  "Not in a hurry - nightly reconciliation",
  "Kyra onboarding flows for enterprise tenants",
  "FO Tests - back office regression",
  "KF-2271 refund journeys across currencies",
  "Contract renegotiation - batch billing on the successor (E2E)",
];
const WIDE_WORKFLOWS = [
  "Contract renegotiation - batch billing on the successor (E2E)",
  "Invoice generation after the amendment is countersigned",
  "Create order",
];
const WIDE_OVERVIEW = {
  ...OVERVIEW,
  groups: [
    ...LONG_NAMES.map((name, index) => ({
      projectId: `p-long-${index}`,
      name,
      lastRunAt: index === 0 ? ago(2 * HOUR) : null,
      marks: [],
      latestProjectRun: null,
      workflows:
        index === 0
          ? WIDE_WORKFLOWS.map((workflowName, position) => ({
              workflowId: `wf-wide-${position}`,
              name: workflowName,
              lastRunAt: ago((2 + position) * HOUR),
              marks: passes(30, (2 + position) * HOUR, `wide-${position}`),
              pace: steadyPace,
            }))
          : [{ workflowId: `wf-never-${index}`, name: `${name} smoke`, lastRunAt: null, marks: [], pace: NEVER_RUN_PACE }],
    })),
    OVERVIEW.groups[0]!,
  ],
};

test.describe("Home", () => {
  for (const theme of ["light", "dark"] as const) {
    test(`sizes the columns to long names and mostly unrun projects, ${theme}`, async ({ page }) => {
      await openHome(page, theme, OPERATIONS, WIDE_OVERVIEW);
      const section = page.getByRole("region", { name: "Recent runs by project and workflow" });
      await section.getByRole("button", { name: /^Not in a hurry/ }).click();
      await expect(section.getByRole("button", { name: WIDE_WORKFLOWS[0]!, exact: true })).toBeVisible();
      for (const width of [1440, 1100, 800]) {
        await page.setViewportSize({ width, height: 960 });
        await page.mouse.move(0, 0);
        await settleAnimations(page);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        await captureEvidence(page, `home-${theme}-columns-workflow-${width}.png`, { fullPage: true });
        // At 1440 the Status and Change texts read in full; narrower, the name is what keeps its room.
        if (width === 1440) {
          const clipped = await section
            .locator("span.truncate")
            .filter({ hasText: /^(Stopped at|Failing since|\+\d+ms slower since|Not reached at|Passed$|Running$)/ })
            .evaluateAll((texts) => texts.filter((text) => text.scrollWidth > text.clientWidth).map((text) => text.textContent));
          expect(clipped).toEqual([]);
        }
      }
      await page.setViewportSize({ width: 1440, height: 960 });
      await page.getByRole("tab", { name: "By API call" }).click();
      await expect(page.getByRole("tabpanel", { name: "By API call" })).toBeVisible();
      for (const width of [1440, 1100, 800]) {
        await page.setViewportSize({ width, height: 960 });
        await page.mouse.move(0, 0);
        await settleAnimations(page);
        await captureEvidence(page, `home-${theme}-columns-api-${width}.png`, { fullPage: true });
      }
    });
  }

  test("pages through visible project and workflow rows and searches every page", async ({ page }) => {
    await openHome(page, "dark", OPERATIONS, BULK_OVERVIEW);
    const section = page.getByRole("region", { name: "Recent runs by project and workflow" });
    const bulkRows = section.getByRole("button", { name: /^Bulk check \d+$/ });
    // The counts are of every workflow, not of the rows drawn.
    await expect(page.getByRole("group", { name: "Filter workflows" }).getByRole("button", { name: `All ${BULK_COUNT + 6}` })).toBeVisible();

    await section.getByRole("button", { name: /^Bulk/ }).click();
    await expect(bulkRows.first()).toHaveText("Bulk check 1");
    const pager = section.getByRole("navigation", { name: "Pagination" });
    await expect(section.locator("button[aria-expanded]")).toHaveCount(10);
    await expect(pager).toBeInViewport();
    const firstPageCount = await bulkRows.count();
    await pager.getByRole("button", { name: "Next page" }).press("Enter");
    await expect(section.getByRole("button", { name: `Bulk Bulk check ${firstPageCount + 1}`, exact: true })).toBeVisible();
    await pager.getByRole("button", { name: "Previous page" }).click();
    await expect(bulkRows.first()).toHaveText("Bulk check 1");
    await page.setViewportSize({ width: 800, height: 560 });
    await expect.poll(() => section.locator("button[aria-expanded]").count()).toBeLessThan(10);
    await expect.poll(() => section.evaluate((element) => {
      const scroller = element.closest(".overflow-y-auto")!;
      return scroller.scrollHeight - scroller.clientHeight;
    })).toBe(0);
    await pager.getByRole("button", { name: "Last page" }).click();
    await expect(section.getByText(`Bulk check ${BULK_COUNT}`, { exact: true })).toBeInViewport();

    // A search reaches any of them.
    await page.getByRole("textbox", { name: "Find a workflow" }).fill("Bulk check 150");
    await expect(bulkRows).toHaveText(["Bulk check 150"]);
    await expect(pager).toHaveCount(0);
  });

  test("fits API calls and pagination in short windows", async ({ page }) => {
    const operations = Array.from({ length: 21 }, (_, index) => ({
      ...OPERATIONS.operations[1]!, path: `/items/${index}`, label: `GET /items/${index}`,
    }));
    await openOperations(page, "dark", { ...OPERATIONS, operations });
    const table = page.getByRole("region", { name: "Response times by API call" });
    const calls = table.getByText(/^\/items\//);
    await expect(calls).toHaveCount(10);
    await table.getByRole("button", { name: "Next page" }).click();
    await expect(calls.first()).toHaveText("/items/10");
    await table.getByRole("button", { name: "Last page" }).click();
    await expect(calls).toHaveText(["/items/20"]);
    await table.getByRole("button", { name: "First page" }).click();
    await page.setViewportSize({ width: 800, height: 560 });
    await expect.poll(() => calls.count()).toBeLessThan(10);
    await expect.poll(() => table.evaluate((element) => {
      const scroller = element.closest(".overflow-y-auto")!;
      return scroller.scrollHeight - scroller.clientHeight;
    })).toBe(0);
    await expect(table.getByRole("navigation")).toBeInViewport();
  });

  test("shows a long failure message in full, on hover and in the opened run", async ({ page }) => {
    await openHome(page, "dark", OPERATIONS, LONG_OVERVIEW, LONG_DETAIL);
    await page.getByRole("button", { name: "Create order", exact: true }).click();
    const runs = page.getByRole("list", { name: "Recent runs" });
    await runs.getByRole("button", { name: /500 Internal/ }).click();
    const reason = page.getByRole("region", { name: "Why it failed" });
    await expect(reason).toContainText("retryable");
    await runs.getByRole("button", { name: /500 Internal/ }).getByText(/500 Internal/).hover();
    await expect(page.getByRole("tooltip")).toContainText("upstream timeout while reserving stock");
    await settleAnimations(page);
    await captureEvidence(page, "home-dark-long-error-hover.png", { fullPage: true });

    await page.setViewportSize({ width: 800, height: 900 });
    await page.mouse.move(0, 0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await settleAnimations(page);
    await captureEvidence(page, "home-dark-long-error-800.png", { fullPage: true });
    const opened = page.getByRole("region", { name: /^Run at / });
    await expect(opened.getByText("usually 300ms")).toBeVisible();
    await opened.scrollIntoViewIfNeeded();
    await opened.screenshot({ path: ".omo/evidence/home-dark-opened-run-800.png" });
    await page.setViewportSize({ width: 1440, height: 960 });
    await opened.screenshot({ path: ".omo/evidence/home-dark-opened-run.png" });
  });


  test("says what is failing and opens the project it is in", async ({ page }) => {
    await openHome(page);

    await expect(page.getByText("Create order failed its last run. Login → refresh token is running now.")).toBeVisible();
    await expect(page.getByRole("button", { name: /^Checkout smoke/ })).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByRole("button", { name: /^Catalog contract/ })).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByText("Stopped at Create order")).toBeVisible();
    await expect(page.getByRole("group", { name: /^Create order: last 29 runs, 4 failed, failing since / })).toBeVisible();
    await expect(page.getByText(/^Failing since /)).toBeVisible();
    // A slowdown is said in words as well as drawn in amber.
    await expect(page.getByRole("group", { name: /^Login → refresh token: last 30 runs, 0 failed, \+\d+ms slower since / })).toBeVisible();
    await expect(page.getByText(/^\+\d+ms slower since /).last()).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Main navigation" }).getByRole("button", { name: "Home" })).toHaveAttribute("aria-current", "page");
    await captureEvidence(page, "home-dark.png", { fullPage: true });
  });

  test("filters to failing workflows and sorts by name", async ({ page }) => {
    await openHome(page);
    const filters = page.getByRole("group", { name: "Filter workflows" });
    await expect(filters.getByRole("button", { name: "All 6" })).toHaveAttribute("aria-pressed", "true");
    await filters.getByRole("button", { name: "Failing 1" }).click();

    await expect(page.getByRole("button", { name: "Create order", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Login → refresh token", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Catalog contract/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Not in a project/ })).toHaveCount(0);
    await captureEvidence(page, "home-filter-failing.png", { fullPage: true });

    await filters.getByRole("button", { name: "All 6" }).click();
    await page.getByRole("button", { name: "Sort: Latest run" }).click();
    await page.getByRole("option", { name: "Name" }).click();
    await expect(page.getByRole("button", { name: "Sort: Name" })).toBeVisible();

    const section = page.getByRole("region", { name: "Recent runs by project and workflow" });
    const workflowRows = section.getByRole("button", {
      name: /^(Cleanup test data|Create order|Login → refresh token|Refund partial payment)$/,
    });
    expect(await workflowRows.allTextContents()).toEqual([
      "Cleanup test data",
      "Create order",
      "Login → refresh token",
      "Refund partial payment",
    ]);
    const looseGroup = await section.getByRole("button", { name: /^Not in a project/ }).boundingBox();
    const catalogGroup = await section.getByRole("button", { name: /^Catalog contract/ }).boundingBox();
    expect(looseGroup!.y).toBeLessThan(catalogGroup!.y);
    await captureEvidence(page, "home-sort-name.png", { fullPage: true });
  });

  test("shows a slower workflow in amber, with the change said in words", async ({ page }) => {
    await openHome(page, "light");
    const row = page.getByRole("group", { name: /^Login → refresh token/ }).locator("xpath=ancestor::div[contains(@class,'grid')][1]");
    await expect(row.getByText(/^\+\d+ms slower since /).last()).toBeVisible();
    // The slow passes are named in their own tooltip, not only drawn amber.
    await expect(row.getByRole("button", { name: /· slower than usual$/ })).toHaveCount(5);
    await captureEvidence(page, "home-light-slower.png", { clip: { x: 288, y: 130, width: 1150, height: 260 } });
  });

  test("opens a workflow into its chart, its runs with their steps, and the newest run", async ({ page }) => {
    await openHome(page, "light");
    await page.getByRole("button", { name: "Create order", exact: true }).click();
    const runs = page.getByRole("list", { name: "Recent runs" });
    const newest = runs.getByRole("button").first();
    await expect(newest).toContainText("claude-code");
    await expect(newest).toContainText(FAILURE);
    await expect(newest).toHaveAttribute("aria-current", "true");
    // The edit before the failures, who made it, and each run's steps by name.
    await expect(page.getByRole("img", { name: /^Edited by claude-code at / })).toBeVisible();
    await expect(newest.getByRole("img", { name: /^Steps: Log in · 320ms · usually 300ms; POST \/orders · failed after 1\.48s$/ })).toBeVisible();
    // The chosen run's waterfall, under its own heading.
    const opened = page.getByRole("region", { name: /^Run at / });
    await expect(opened.getByRole("button", { name: "Open on canvas" })).toBeVisible();
    await expect(opened.getByText("POST /orders").first()).toBeVisible();
    await captureEvidence(page, "home-light-expanded.png", { fullPage: true });

    // ↓ moves to the next older run, and the chart follows.
    await newest.focus();
    await page.keyboard.press("ArrowDown");
    await expect(runs.getByRole("button").nth(1)).toHaveAttribute("aria-current", "true");
    await expect(runs.getByRole("button").nth(1)).toBeFocused();

    // At the narrowest window the open row still fits without scrolling sideways.
    await page.setViewportSize({ width: 800, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await captureEvidence(page, "home-light-expanded-800.png", { fullPage: true });
  });

  for (const theme of ["dark", "light"] as const) {
    test(`colours runs by result in ${theme}`, async ({ page }) => {
      await openHome(page, theme);
      await page.getByRole("button", { name: "Login → refresh token", exact: true }).click();
      await page.getByRole("button", { name: "Create order", exact: true }).click();
      await expect(page.getByRole("region", { name: /^Run at / }).first()).toBeVisible();
      for (const width of [1440, 800]) {
        await page.setViewportSize({ width, height: 960 });
        await page.mouse.move(0, 0);
        await settleAnimations(page);
        await captureEvidence(page, `home-${theme}-colour-workflow-${width}.png`, { fullPage: true });
      }
      await page.setViewportSize({ width: 1440, height: 960 });
      await page.getByRole("tab", { name: "By API call" }).click();
      await expect(page.getByRole("tabpanel", { name: "By API call" })).toBeVisible();
      for (const width of [1440, 800]) {
        await page.setViewportSize({ width, height: 960 });
        await page.mouse.move(0, 0);
        await settleAnimations(page);
        await captureEvidence(page, `home-${theme}-colour-api-${width}.png`, { fullPage: true });
      }
    });
  }

  test("moves through runs with the keyboard, finds workflows with /, and opens with Enter", async ({ page }) => {
    await openHome(page, "light");
    await page.getByRole("button", { name: "Create order", exact: true }).click();
    const runs = page.getByRole("list", { name: "Recent runs" });
    const chart = page.getByRole("group", { name: /^Create order: time taken by the last / });
    const columns = chart.getByRole("button");
    const columnCount = await columns.count();
    await expect(runs.getByRole("button").first()).toHaveAttribute("aria-current", "true");

    await columns.nth(columnCount - 1).focus();
    await page.keyboard.press("ArrowLeft");
    await expect(columns.nth(columnCount - 2)).toBeFocused();
    await expect(columns.nth(columnCount - 2)).toHaveAttribute("aria-pressed", "true");
    await expect(runs.getByRole("button").nth(1)).toHaveAttribute("aria-current", "true");
    await page.keyboard.press("Home");
    await expect(columns.first()).toBeFocused();
    await expect(columns.first()).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("End");
    await expect(columns.last()).toBeFocused();
    await expect(columns.last()).toHaveAttribute("aria-pressed", "true");

    await page.keyboard.press("/");
    const search = page.getByRole("textbox", { name: "Find a workflow" });
    await expect(search).toBeFocused();
    await page.keyboard.type("/orders");
    await expect(search).toHaveValue("/orders");
    await expect(page.getByRole("heading", { name: /^No workflows match “\/orders”/ })).toBeVisible();
    await settleAnimations(page);
    await captureEvidence(page, "home-light-search-no-match.png", { fullPage: true });
    await page.keyboard.press("Escape");
    await expect(search).toHaveValue("");
    await expect(search).not.toBeFocused();
    // A query that matched nothing does not close the workflow that was open.
    await expect(runs).toBeVisible();

    await search.fill("login");
    await expect(page.getByRole("button", { name: "Login → refresh token", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Create order", exact: true })).toHaveCount(0);
    await page.setViewportSize({ width: 800, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await settleAnimations(page);
    await captureEvidence(page, "home-light-search-800.png", { fullPage: true });

    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 1440, height: 960 });
    // Still open from before the search.
    const newest = runs.getByRole("button").first();
    await expect(newest).toBeVisible();
    await newest.focus();
    await page.keyboard.press("Enter");
    await expect(page).not.toHaveURL(/\/home$/);
  });

  test("offers a failed run's next steps, and compares it with the version that last passed", async ({ page }) => {
    await openHome(page, "light");
    await page.getByRole("button", { name: "Create order", exact: true }).click();
    const opened = page.getByRole("region", { name: /^Run at / });
    await expect(opened.getByRole("button", { name: "Rerun failed steps" })).toBeVisible();
    await expect(opened.getByText("POST /orders").first()).toBeVisible();
    await captureEvidence(page, "home-light-run-actions.png", { clip: { x: 360, y: 740, width: 1040, height: 60 } });

    await opened.getByRole("button", { name: "Compare with last pass" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText(/^The version that passed at .*Edited since by claude-code\.$/)).toBeVisible();
    const changes = dialog.getByRole("list", { name: "Changed nodes" }).getByRole("listitem");
    await expect(changes).toHaveCount(2);
    await expect(changes.first()).toContainText("Get users");
    await expect(changes.first()).toContainText("url, timeout");
    await expect(changes.last()).toContainText("Removed");
    await settleAnimations(page);
    await captureEvidence(page, "home-light-compare.png");
  });

  test("shows an expanded workflow in dark", async ({ page }) => {
    await openHome(page, "dark");
    await page.getByRole("button", { name: "Create order", exact: true }).click();
    const opened = page.getByRole("region", { name: /^Run at / });
    await expect(opened.getByText("POST /orders").first()).toBeVisible();
    await captureEvidence(page, "home-dark-expanded.png", { fullPage: true });

    await opened.getByRole("button", { name: "Compare with last pass" }).click();
    await expect(page.getByRole("dialog").getByRole("list", { name: "Changed nodes" })).toBeVisible();
    await settleAnimations(page);
    await captureEvidence(page, "home-dark-compare.png");
  });

  test("keeps an opened run's actions together at the narrowest window", async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 900 });
    await openHome(page, "light");
    await page.getByRole("button", { name: "Create order", exact: true }).click();
    const opened = page.getByRole("region", { name: /^Run at / });
    const rerun = opened.getByRole("button", { name: "Rerun failed steps" });
    const canvas = opened.getByRole("button", { name: "Open on canvas" });
    await expect(canvas).toBeVisible();
    // The actions sit on one line, right-aligned, rather than leaving Open on canvas alone under the title.
    const [rerunBox, canvasBox] = await Promise.all([rerun.boundingBox(), canvas.boundingBox()]);
    expect(Math.abs((rerunBox?.y ?? 0) - (canvasBox?.y ?? 1))).toBeLessThan(4);
    await opened.locator("header").screenshot({ path: ".omo/evidence/home-light-run-actions-800.png" });
  });

  for (const theme of ["light", "dark"] as const) {
    test(`keeps the tutorial and open-from-git buttons in the title row, ${theme}`, async ({ page }) => {
      await openHome(page, theme, OPERATIONS, LONG_OVERVIEW, LONG_DETAIL);
      const main = page.getByRole("main");
      for (const width of [1440, 800]) {
        await page.setViewportSize({ width, height: 900 });
        const heading = main.getByRole("heading", { level: 1 });
        const tutorial = main.getByRole("button", { name: "Start tutorial" });
        const git = main.getByRole("button", { name: /Open from git/ });
        await expect(tutorial).toBeVisible();
        await expect(git).toBeVisible();
        const [titleBox, tutorialBox, gitBox, newBox] = await Promise.all([
          heading.boundingBox(),
          tutorial.boundingBox(),
          git.boundingBox(),
          main.getByRole("button", { name: "New workflow" }).boundingBox(),
        ]);
        // Same row as the headline's top, to the left of New workflow.
        expect(Math.abs((tutorialBox?.y ?? 0) - (gitBox?.y ?? 1))).toBeLessThan(4);
        expect((gitBox?.x ?? 0) + (gitBox?.width ?? 0)).toBeLessThan(newBox?.x ?? 0);
        expect(tutorialBox?.y ?? 0).toBeLessThan((titleBox?.y ?? 0) + 60);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        await settleAnimations(page);
        await captureEvidence(page, `home-${theme}-title-row-${width}.png`, {
          clip: { x: 0, y: 0, width, height: 260 },
        });
      }
    });
  }

  test("names the workspace and keeps the actions in the title row at the narrowest window", async ({ page }) => {
    await openHome(page, "light");
    await expect(page.getByText("Personal", { exact: true }).first()).toBeVisible();
    await page.setViewportSize({ width: 1024, height: 800 });
    await captureEvidence(page, "home-light-1024.png", { fullPage: true });
    await page.setViewportSize({ width: 800, height: 700 });
    // The sidebar has a New workflow button too, until it collapses at this width.
    await expect(page.getByRole("main").getByRole("button", { name: "New workflow" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Start tutorial" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await captureEvidence(page, "home-light-800.png", { fullPage: true });
  });

  test("makes New workflow the next step when the workspace has no workflows", async ({ page }) => {
    await installDesktopIpc(page, {
      runOverview: {
        ...OVERVIEW,
        groups: [{ projectId: null, name: null, lastRunAt: null, marks: [], latestProjectRun: null, workflows: [] }],
      },
      environments: [environment("env-staging", "staging")],
    });
    await page.setViewportSize({ width: 1440, height: 960 });
    await navigateDesktop(page, "/personal/personal/home");
    await expect(page.getByRole("heading", { name: "No workflows yet" })).toBeVisible();
    await expect(page.getByRole("main").getByRole("button", { name: "New workflow" })).toHaveCount(1);
    await captureEvidence(page, "home-empty-no-workflows.png", { fullPage: true });
  });

  test("says nothing has run yet, with the actions in reach", async ({ page }) => {
    await installDesktopIpc(page, { environments: [environment("env-staging", "staging")] });
    await page.setViewportSize({ width: 1024, height: 800 });
    await navigateDesktop(page, "/personal/personal/home");
    await expect(page.getByRole("heading", { name: /^Nothing has run/ })).toBeVisible();
    await captureEvidence(page, "home-empty-never-run.png", { fullPage: true });
  });

  test("says when the runs cannot be read and offers a retry", async ({ page }) => {
    await installDesktopIpc(page, { runOverview: OVERVIEW, environments: [environment("env-staging", "staging")] });
    // Runs after the fixture's script, so it can wrap the IPC it installed.
    await page.addInitScript(() => {
      const ipc = window.__APIWEAVE_IPC__;
      if (ipc === undefined) return;
      const invoke = ipc.invoke;
      ipc.invoke = async (domain, action, payload) =>
        domain === "runs" && action === "overview"
          ? { ok: false as const, error: { code: "internal" as const, message: "database is locked" } }
          : invoke(domain, action, payload);
    });
    await page.setViewportSize({ width: 1440, height: 960 });
    await navigateDesktop(page, "/personal/personal/home");
    await expect(page.getByRole("heading", { name: "Runs could not be loaded" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    await captureEvidence(page, "home-error.png", { fullPage: true });
  });

  test("has no detectable accessibility violations", async ({ page }) => {
    await openHome(page);
    const results = await new AxeBuilder({ page }).include("main").analyze();
    expect(results.violations).toEqual([]);
  });

  test("shows each API call's response times, with a slowdown said in words", async ({ page }) => {
    await openOperations(page, "light");
    const table = page.getByRole("region", { name: "Response times by API call" });
    await expect(table.getByText(/^\+\d+ms slower since /)).toBeVisible();
    await expect(table.getByRole("img", { name: /^POST \/orders: median response time in 12 3-hour slots/ })).toBeVisible();
    await expect(table.getByText("and 1 more")).toBeVisible();
    await settleAnimations(page);
    await captureEvidence(page, "home-light-operations.png", { fullPage: true });

    await page.getByRole("group", { name: "Filter API calls" }).getByRole("button", { name: "Failing 1" }).click();
    await expect(table.getByText("/users/{id}")).toHaveCount(0);
    await page.getByRole("group", { name: "Filter API calls" }).getByRole("button", { name: "All 3" }).click();

    await page.setViewportSize({ width: 800, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await captureEvidence(page, "home-light-operations-800.png", { fullPage: true });
  });

  test("adds a response-time check from a slower API call and returns focus", async ({ page }) => {
    await openOperations(page, "light");
    const table = page.getByRole("region", { name: "Response times by API call" });
    await expect(table.getByRole("button", { name: "Add a check on the response time of GET /users/{id}", exact: true })).toHaveCount(0);
    const opener = table.getByRole("button", { name: "Add a check on the response time of POST /orders", exact: true });
    await expect(opener).toBeVisible();

    await page.evaluate(() => {
      const ipc = window.__APIWEAVE_IPC__;
      if (ipc === undefined) throw new Error("the desktop IPC bridge is installed");
      const invoke = ipc.invoke.bind(ipc);
      ipc.invoke = async (domain, action, payload) => {
        if (domain === "assertions" && action === "addResponseTimeCheck") {
          const { workflowId } = payload as { readonly workflowId: string };
          return { ok: true as const, data: { workflowId, added: 1, already: 0, blocked: [] } };
        }
        return invoke(domain, action, payload);
      };
    });

    await opener.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: "Add a response-time check" })).toBeVisible();
    await expect(dialog.getByLabel("Fail the run when POST /orders takes longer than (ms)")).toHaveValue("550");
    await expect(dialog.getByRole("checkbox", { name: "Create order" })).toBeChecked();
    await dialog.getByRole("button", { name: "Add check", exact: true }).click();
    await expect(dialog.getByRole("status")).toHaveText("Create order: check added.");
    await dialog.getByRole("button", { name: "Done", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
  });

  test("shows API calls in the dark theme", async ({ page }) => {
    await openOperations(page, "dark");
    await settleAnimations(page);
    await captureEvidence(page, "home-dark-operations.png", { fullPage: true });
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);
  });
  test("across every environment, says where each API call's times were measured", async ({ page }) => {
    const [first, second, third] = OPERATIONS.operations;
    await openOperations(page, "dark", {
      ...OPERATIONS,
      environmentId: null,
      operations: [first, { ...second, environmentId: "env-dev" }, { ...third, environmentId: null }],
    });
    await page.getByRole("button", { name: "Environment: staging" }).click();
    await page.getByRole("option", { name: "All environments" }).click();
    const table = page.getByRole("region", { name: "Response times by API call" });
    await expect(table.getByText("on dev")).toBeVisible();
    await expect(table.getByText("with no environment")).toBeVisible();
    await page.setViewportSize({ width: 800, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await settleAnimations(page);
    await captureEvidence(page, "home-dark-operations-all-800.png", { fullPage: true });
  });

  test("filters API calls to the slower ones, and moves between the views by keyboard", async ({ page }) => {
    await openOperations(page, "light");
    await page.getByRole("group", { name: "Filter API calls" }).getByRole("button", { name: "Slower 1" }).click();
    const table = page.getByRole("region", { name: "Response times by API call" });
    await expect(table.getByText("/users/{id}")).toHaveCount(0);
    await table.getByRole("button", { name: "Open Create order on canvas" }).focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await settleAnimations(page);
    await captureEvidence(page, "home-light-operations-slower-focus.png");

    await page.getByRole("tab", { name: "By API call" }).focus();
    await page.keyboard.press("ArrowLeft");
    await expect(page.getByRole("tab", { name: "By workflow" })).toBeFocused();
  });

  test("says when no API call has run yet", async ({ page }) => {
    await openOperations(page, "light", { ...OPERATIONS, operations: [] });
    await expect(page.getByText("No API calls have run yet")).toBeVisible();
    await captureEvidence(page, "home-light-operations-empty.png");
  });
});
