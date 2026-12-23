import type { Locator, Page } from "@playwright/test";

export const DESKTOP_WORKSPACE = {
  workspaceId: "workspace-personal",
  slug: "personal",
  name: "Personal",
  description: "Local workspace",
  isPersonal: true,
  rev: 0,
  createdAt: "2026-07-20T00:00:00.000Z",
  updatedAt: "2026-07-20T00:00:00.000Z",
} as const;

export const DESKTOP_WORKFLOW = {
  workflowId: "workflow-smoke",
  workspaceId: DESKTOP_WORKSPACE.workspaceId,
  name: "Desktop smoke workflow",
  description: "Canonical Playwright fixture",
  nodes: [
    {
      nodeId: "start-1",
      type: "start",
      label: "Start",
      position: { x: 80, y: 140 },
      config: {},
    },
    {
      nodeId: "request-1",
      type: "http-request",
      label: "Get users",
      position: { x: 320, y: 140 },
      config: {
        method: "GET",
        url: "https://api.example.com/users",
        queryParams: [{ key: "page", value: "1" }],
        headers: [{ key: "Accept", value: "application/json" }],
        cookies: [],
        bodyType: "json",
        body: '{\n  "active": true\n}',
        timeout: 30,
        followRedirects: true,
        sslVerify: true,
        continueOnFail: false,
      },
    },
  ],
  edges: [
    {
      edgeId: "edge-start-request",
      source: "start-1",
      target: "request-1",
      sourceHandle: null,
      targetHandle: null,
      label: null,
    },
  ],
  variables: {},
  tags: ["smoke"],
  collectionId: null,
  selectedEnvironmentId: null,
  nodeTemplates: [],
  rev: 0,
  createdAt: "2026-07-20T00:00:00.000Z",
  updatedAt: "2026-07-20T00:00:00.000Z",
} as const;

interface DesktopIpcOptions {
  /** The single workflow the mock serves. Defaults to {@link DESKTOP_WORKFLOW}. */
  readonly workflow?: unknown;
  /** Seeded before the app boots — e.g. `autoSaveEnabled: "false"`. */
  readonly storage?: Readonly<Record<string, string>>;
  /** What `runs.overview` answers (the Home page). Defaults to the workflow, never run. */
  readonly runOverview?: unknown;
  /** What `environments.list` answers. Defaults to none. */
  readonly environments?: readonly unknown[];
  /** What `runs.operations` answers (Home's By API call tab). Defaults to no calls. */
  readonly runOperations?: unknown;
  /** What `runs.workflowDetail` answers, by workflow id (an expanded Home row). Unlisted ids fail with not_found. */
  readonly runWorkflowDetails?: Readonly<Record<string, unknown>>;
  /** What `runs.get` answers, by run id. Unlisted ids fail with not_found. */
  readonly runs?: Readonly<Record<string, unknown>>;
  /** What `workflows.listRevisions` answers. Defaults to none kept. */
  readonly workflowRevisions?: readonly unknown[];
  /** What `workflows.getRevision` answers, by revision id. Unlisted ids fail with not_found. */
  readonly workflowRevision?: Readonly<Record<string, unknown>>;
  /** What `onboarding.state` answers. Defaults to nothing left to offer. */
  readonly onboarding?: unknown;
}

/** The Home page's overview for one workflow that has never run, outside any project. */
function neverRunOverview(workflow: { readonly workflowId: string; readonly name: string }): unknown {
  return {
    workspaceId: DESKTOP_WORKSPACE.workspaceId,
    environmentId: null,
    runsPerWorkflow: 30,
    groups: [
      {
        projectId: null,
        name: null,
        lastRunAt: null,
        marks: [],
        latestProjectRun: null,
        workflows: [
          {
            workflowId: workflow.workflowId,
            name: workflow.name,
            lastRunAt: null,
            marks: [],
            pace: { usualMs: null, recentMs: null, slower: false, slowerSince: null, failingSince: null, flips: 0, flaky: false },
          },
        ],
      },
    ],
  };
}

export async function installDesktopIpc(
  page: Page,
  options: DesktopIpcOptions = {},
): Promise<void> {
  const workflow = (options.workflow ?? DESKTOP_WORKFLOW) as { readonly workflowId: string; readonly name: string };
  await page.addInitScript(
    ({ workflow, workspace, storage, runOverview, runOperations, environments, runWorkflowDetails, runs, workflowRevisions, workflowRevision, onboarding }) => {
      // App settings are read from localStorage on first render, so a test that
      // needs autosave off has to write it before the bundle runs.
      for (const [key, value] of Object.entries(storage)) {
        localStorage.setItem(key, value);
        // The pre-namespace key, still read as a fallback.
        localStorage.setItem(key.replace(/^apiweave:v1:/, ""), value);
      }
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
      window.__APIWEAVE_IPC__ = {
        invoke: async (domain, action, payload) => {
          let data: unknown = null;
          let handled = false;
          if (domain === "workspaces" && action === "list") {
            data = [workspace];
            handled = true;
          }
          if (domain === "workspaces" && action === "create") {
            const { name, slug } = payload as { readonly name: string; readonly slug: string };
            data = { ...workspace, workspaceId: `ws-${slug}`, name, slug, isPersonal: false };
            handled = true;
          }
          if (domain === "workflows" && action === "list") {
            data = { items: [workflow], total: 1 };
            handled = true;
          }
          if (domain === "workflows" && action === "listItems") {
            data = { items: [toItem({ ...workflow })], total: 1 };
            handled = true;
          }
          if (
            domain === "workflows" &&
            (action === "get" || action === "update")
          ) {
            data = workflow;
            handled = true;
          }
          if (
            ["environments", "projects", "runs"].includes(domain) &&
            action.startsWith("list")
          ) {
            data =
              domain === "environments"
                ? { items: environments, total: environments.length }
                : { items: [], total: 0 };
            handled = true;
          }
          if (domain === "runs" && action === "overview") {
            data = runOverview;
            handled = true;
          }
          if (domain === "runs" && action === "operations") {
            data = runOperations;
            handled = true;
          }
          if (domain === "runs" && action === "workflowDetail") {
            const { workflowId } = payload as { readonly workflowId: string };
            if (workflowId in runWorkflowDetails) {
              data = runWorkflowDetails[workflowId];
              handled = true;
            }
          }
          if (domain === "workflows" && action === "listRevisions") {
            data = workflowRevisions;
            handled = true;
          }
          if (domain === "workflows" && action === "getRevision") {
            const { revisionId } = payload as { readonly revisionId: string };
            if (revisionId in workflowRevision) {
              data = workflowRevision[revisionId];
              handled = true;
            }
          }
          if (domain === "runs" && action === "get") {
            const { runId } = payload as { readonly runId: string };
            if (runId in runs) {
              data = runs[runId];
              handled = true;
            }
          }
          if (domain === "runs" && action === "history") {
            data = { items: [], nextCursor: null };
            handled = true;
          }
          if (domain === "onboarding" && action === "state") {
            data = onboarding;
            handled = true;
          }
          if (domain === "secrets" && action === "list") {
            data = [];
            handled = true;
          }
          if (!handled) {
            return {
              ok: false as const,
              error: {
                code: "not_found" as const,
                message: `Unhandled E2E IPC call: ${domain}.${action}`,
              },
            };
          }
          return { ok: true as const, data };
        },
        onRunProgress: () => () => undefined,
        onWorkflowChanged: () => () => undefined,
      };
    },
    {
      workflow,
      workspace: DESKTOP_WORKSPACE,
      storage: options.storage ?? {},
      runOverview: options.runOverview ?? neverRunOverview(workflow),
      environments: options.environments ?? [],
      runOperations: options.runOperations ?? {
        workspaceId: DESKTOP_WORKSPACE.workspaceId,
        environmentId: null,
        operations: [],
      },
      runWorkflowDetails: options.runWorkflowDetails ?? {},
      runs: options.runs ?? {},
      workflowRevisions: options.workflowRevisions ?? [],
      workflowRevision: options.workflowRevision ?? {},
      onboarding: options.onboarding ?? { setupPending: false, release: null, savedSettings: [] },
    },
  );
}

export async function navigateDesktop(page: Page, path: string): Promise<void> {
  await page.goto(`/#${path}`);
  await page.waitForLoadState("domcontentloaded");
}

/** A workflow's row in the sidebar, scoped to the sidebar landmark. */
export function sidebarWorkflowButton(page: Page, name: string): Locator {
  return page
    .getByRole("complementary", { name: "Sidebar" })
    .getByRole("button", { name: new RegExp(name) });
}

export async function captureEvidence(
  page: Page,
  filename: string,
  options: Parameters<Page["screenshot"]>[0] = {},
): Promise<void> {
  await page.screenshot({
    ...options,
    path: `.omo/evidence/${filename}`,
  });
}
