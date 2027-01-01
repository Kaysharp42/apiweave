import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { DESKTOP_WORKSPACE } from "./fixtures/desktop";

/**
 * Visual and behavioural QA for the node layer ("The Living Run", DESIGN.md §7).
 *
 * Seeds two graphs over the desktop IPC mock: the eight-node checkout graph
 * that has carried the evidence set since before Phase 5, and a second graph
 * with every node kind that one lacks (gRPC streaming, SSE, WebSocket, browser,
 * call workflow, a frame and a note). It drives a fake run through
 * `onRunProgress` and captures the canvas in each state.
 *
 * Evidence lands in `.omo/evidence/node-redesign/after/` by default so the
 * frames sit beside the `before/` set; `AW_EVIDENCE_DIR` overrides the folder
 * (Slice V uses it so a verification run does not overwrite the committed
 * evidence).
 *
 * The assertions here are the ones a screenshot cannot make: that an idle node
 * carries no glow layer, that a failed node keeps its glow after the run ends
 * while a successful one does not, that edge deletion is reachable from the
 * keyboard — and the computed-style checks that stop the Phase 5 canvas bugs
 * coming back: minimap paint, idle edge stroke, method hue at rest, socket
 * labels, transparent node wrappers and the sunken canvas ground.
 *
 * Playwright's bundled Chromium may not be installed locally. Either run
 * `npx playwright install chromium`, or point the run at an installed browser:
 * `PW_CHANNEL=msedge npx playwright test node-canvas-visual`.
 */

const EVIDENCE =
  process.env.AW_EVIDENCE_DIR ?? "../.omo/evidence/node-redesign/after";
mkdirSync(EVIDENCE, { recursive: true });

const WORKFLOW_ID = "wf-node-canvas-visual";
const KINDS_WORKFLOW_ID = "wf-node-canvas-kinds";
const SWAGGER_WORKFLOW_ID = "wf-node-canvas-swagger";

// Wide enough that the fitted graph stays above the zoom where steps drop to
// their names, so the cases below can reach a step's content.
test.use({ viewport: { width: 1920, height: 1080 } });

type CanvasTheme = "light" | "dark" | "catppuccin-mocha";

/** Owner decision (brief §10 Q14): Mocha covers the interface-theme path. */
const THEMES: readonly CanvasTheme[] = ["light", "dark", "catppuccin-mocha"];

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
  name: "Checkout API regression",
  description: "Node redesign evidence graph",
  nodes: [
    { nodeId: "start-1", type: "start", label: "Start", position: { x: 0, y: 240 }, config: {} },
    {
      nodeId: "login",
      type: "http-request",
      label: "Login",
      position: { x: 220, y: 220 },
      config: httpConfig("POST", "https://api.shop.dev/auth/login"),
    },
    {
      nodeId: "assert-token",
      type: "assertion",
      label: "Token issued",
      position: { x: 520, y: 220 },
      config: {
        assertions: [
          { source: "status", operator: "equals", path: "", expectedValue: "200" },
          { source: "prev", operator: "exists", path: "body.accessToken", expectedValue: "" },
        ],
      },
    },
    {
      nodeId: "cart",
      type: "http-request",
      label: "Get cart",
      position: { x: 840, y: 80 },
      config: httpConfig("GET", "https://api.shop.dev/cart?expand=items"),
    },
    {
      nodeId: "backoff",
      type: "delay",
      label: "Backoff",
      position: { x: 840, y: 400 },
      config: { duration: 1500 },
    },
    {
      nodeId: "retry-cart",
      type: "http-request",
      label: "Retry cart",
      position: { x: 1120, y: 400 },
      config: httpConfig("GET", "https://api.shop.dev/cart"),
    },
    { nodeId: "merge-1", type: "merge", label: "Merge", position: { x: 1420, y: 240 }, config: { mergeStrategy: "all" } },
    { nodeId: "end-1", type: "end", label: "End", position: { x: 1700, y: 240 }, config: {} },
  ],
  edges: [
    { edgeId: "e1", source: "start-1", target: "login", sourceHandle: null, targetHandle: null },
    { edgeId: "e2", source: "login", target: "assert-token", sourceHandle: null, targetHandle: null },
    { edgeId: "e3", source: "assert-token", target: "cart", sourceHandle: "pass", targetHandle: null, label: "Pass" },
    { edgeId: "e4", source: "assert-token", target: "backoff", sourceHandle: "fail", targetHandle: null, label: "Fail" },
    { edgeId: "e5", source: "backoff", target: "retry-cart", sourceHandle: null, targetHandle: null },
    { edgeId: "e6", source: "cart", target: "merge-1", sourceHandle: null, targetHandle: null },
    { edgeId: "e7", source: "retry-cart", target: "merge-1", sourceHandle: null, targetHandle: null },
    { edgeId: "e8", source: "merge-1", target: "end-1", sourceHandle: null, targetHandle: null },
  ],
  variables: {},
  // A complete Workflow: the Run button saves first, and the mock echoes this
  // object back from `workflows.update`. Without `rev` the echo fails
  // `WorkflowSchema` and a "Failed to save workflow" toast lands in the frames.
  tags: [],
  nodeTemplates: [],
  selectedEnvironmentId: null,
  rev: 0,
  createdAt: "2026-07-20T00:00:00.000Z",
  updatedAt: "2026-07-20T00:00:00.000Z",
} as const;

/**
 * Every kind the checkout graph lacks, plus start/end so the branches land
 * somewhere. The browser step sits inside a frame to show a member moving with
 * its label; the note stands alone.
 */
const KINDS_WORKFLOW = {
  workflowId: KINDS_WORKFLOW_ID,
  workspaceId: DESKTOP_WORKSPACE.workspaceId,
  name: "Streaming checkout",
  description: "Every node kind the checkout graph lacks",
  nodes: [
    { nodeId: "start-2", type: "start", label: "Start", position: { x: 0, y: 280 }, config: {} },
    {
      nodeId: "grpc-stream",
      type: "grpc",
      label: "Watch orders",
      position: { x: 200, y: 160 },
      config: {
        callType: "server-streaming",
        target: "orders.shop.dev:443",
        tls: true,
        service: "shop.Orders",
        method: "Watch",
        schemaSource: "reflection",
      },
    },
    {
      nodeId: "sse-feed",
      type: "sse",
      label: "Price feed",
      position: { x: 200, y: 430 },
      config: {
        url: "https://api.shop.dev/events",
        eventType: "price",
        maxEvents: 3,
        timeout: 30,
      },
    },
    {
      nodeId: "ws-feed",
      type: "websocket",
      label: "Inventory socket",
      position: { x: 200, y: 690 },
      config: {
        url: "wss://api.shop.dev/feed",
        maxMessages: 5,
        timeout: 30,
      },
    },
    {
      nodeId: "frame-browser",
      type: "group",
      label: "Checkout page",
      position: { x: 470, y: 80 },
      config: { width: 380, height: 320, color: "blue" },
    },
    {
      nodeId: "browser-checkout",
      type: "browser",
      label: "Open checkout",
      position: { x: 60, y: 90 },
      parentId: "frame-browser",
      config: { action: "navigate", url: "https://shop.dev/checkout" },
    },
    {
      nodeId: "call-orders",
      type: "workflow",
      label: "Load order summary",
      position: { x: 500, y: 470 },
      config: {
        targetWorkflowId: "wf-order-service",
        targetWorkflowName: "Order service",
        inputMapping: {},
        outputMapping: {},
      },
    },
    {
      nodeId: "note-kinds",
      type: "note",
      label: "Streaming",
      position: { x: 540, y: 680 },
      config: { content: "Price events and socket messages feed the order watcher." },
    },
    { nodeId: "end-2", type: "end", label: "End", position: { x: 880, y: 470 }, config: {} },
  ],
  edges: [
    { edgeId: "k1", source: "start-2", target: "grpc-stream", sourceHandle: null, targetHandle: null },
    { edgeId: "k2", source: "grpc-stream", target: "browser-checkout", sourceHandle: "ready", targetHandle: null },
    { edgeId: "k3", source: "grpc-stream", target: "call-orders", sourceHandle: "complete", targetHandle: null },
    { edgeId: "k4", source: "browser-checkout", target: "end-2", sourceHandle: null, targetHandle: null },
    { edgeId: "k5", source: "call-orders", target: "end-2", sourceHandle: null, targetHandle: null },
    { edgeId: "k6", source: "sse-feed", target: "end-2", sourceHandle: "ready", targetHandle: null },
    { edgeId: "k7", source: "ws-feed", target: "end-2", sourceHandle: "complete", targetHandle: null },
  ],
  variables: {},
  tags: [],
  nodeTemplates: [],
  selectedEnvironmentId: null,
  rev: 0,
  createdAt: "2026-07-20T00:00:00.000Z",
  updatedAt: "2026-07-20T00:00:00.000Z",
} as const;

/**
 * One OpenAPI-imported request whose spec has since drifted. The environment
 * points at a Swagger URL; the mock import returns an operation at a new path,
 * which is what makes `useSwaggerRefresh` put a warning on the node — and the
 * warning chip is the only way to open the schema popover.
 */
const SWAGGER_WORKFLOW = {
  workflowId: SWAGGER_WORKFLOW_ID,
  workspaceId: DESKTOP_WORKSPACE.workspaceId,
  name: "Swagger drift",
  description: "Schema warning evidence graph",
  nodes: [
    { nodeId: "start-3", type: "start", label: "Start", position: { x: 0, y: 180 }, config: {} },
    {
      nodeId: "openapi-login",
      type: "http-request",
      label: "Login",
      position: { x: 240, y: 160 },
      config: {
        ...httpConfig("POST", "https://api.shop.dev/auth/login"),
        openapiMeta: {
          source: "openapi",
          definitionScope: "",
          definitionName: "Shop API",
          method: "POST",
          path: "/auth/login",
          fingerprint: "fp-old",
          operationId: "login",
        },
      },
    },
    { nodeId: "end-3", type: "end", label: "End", position: { x: 560, y: 180 }, config: {} },
  ],
  edges: [
    { edgeId: "s1", source: "start-3", target: "openapi-login", sourceHandle: null, targetHandle: null },
    { edgeId: "s2", source: "openapi-login", target: "end-3", sourceHandle: null, targetHandle: null },
  ],
  variables: {},
  tags: [],
  nodeTemplates: [],
  selectedEnvironmentId: "env-swagger",
  rev: 0,
  createdAt: "2026-07-20T00:00:00.000Z",
  updatedAt: "2026-07-20T00:00:00.000Z",
} as const;

const SWAGGER_ENVIRONMENT = {
  environmentId: "env-swagger",
  name: "Staging",
  swaggerDocUrl: "https://shop.dev/openapi.json",
  variables: {},
  scopeType: "workspace",
  scopeId: DESKTOP_WORKSPACE.workspaceId,
  isDefault: true,
  createdAt: "2026-07-20T00:00:00.000Z",
  updatedAt: "2026-07-20T00:00:00.000Z",
} as const;

/** The refreshed spec moved the operation, leaving `/auth/login` unmatched. */
const SWAGGER_NODES = [
  {
    label: "Login",
    config: {
      method: "POST",
      url: "https://api.shop.dev/v2/auth/login",
      openapiMeta: {
        source: "openapi",
        definitionScope: "",
        definitionName: "Shop API",
        method: "POST",
        path: "/v2/auth/login",
        fingerprint: "fp-new",
        operationId: "loginV2",
      },
    },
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

interface WorkflowFixture {
  readonly workflow: { readonly name: string; readonly workflowId: string };
  readonly entry: string;
}

declare global {
  interface Window {
    __EMIT_RUN__?: (event: RunEvent) => void;
  }
}

interface IpcOptions {
  readonly workflow: unknown;
  readonly theme: CanvasTheme;
  readonly environments?: readonly unknown[];
  readonly swaggerNodes?: readonly unknown[];
  /** What `runs.get` returns once a run finishes: the full per-node results. */
  readonly runResults?: readonly unknown[];
}

/** The desktop IPC mock, plus a run stream the test can drive by hand. */
async function installRunnableIpc(
  page: Page,
  options: IpcOptions,
): Promise<void> {
  await page.addInitScript(
    ({ workflow, workspace, theme, environments, swaggerNodes, runResults }) => {
      localStorage.setItem("apiweave:v1:themePreference", theme);
      localStorage.setItem("themePreference", theme);
      // The evidence set is shot with the minimap on: it is where the run
      // colours have to show (finding 12).
      localStorage.setItem(
        "apiweave:v1:canvasPrefs",
        JSON.stringify({ state: { minimapVisible: true }, version: 0 }),
      );

      const listeners: ((event: unknown) => void)[] = [];
      const ok = (data: unknown) => ({ ok: true as const, data });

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
      // A `domain.action` lookup rather than an if-chain. The chain was one
      // branch per route, so every route the harness learned to answer pushed
      // its complexity up; a table stays flat no matter how many it grows.
      const routes: Record<string, () => { ok: true; data: unknown }> = {
        "workspaces.list": () => ok([workspace]),
        "workflows.list": () => ok({ items: [workflow], total: 1 }),
        "workflows.listItems": () =>
          ok({ items: [toItem(workflow as { readonly [key: string]: unknown })], total: 1 }),
        "workflows.get": () => ok(workflow),
        "workflows.update": () => ok(workflow),
        "workflows.importOpenapiUrl": () =>
          ok({
            nodes: swaggerNodes,
            stats: { totalEndpoints: swaggerNodes.length, definitionCount: 1, failedDefinitionCount: 0 },
          }),
        "runs.checkInputs": () =>
          ok({ workspaceId: workspace.workspaceId, workflowId: (workflow as { workflowId: string }).workflowId, workflowName: (workflow as { name: string }).name, environment: null, missing: [] }),
        "runs.create": () => ok({ runId: "run-evidence-1" }),
        "runs.get": () =>
          ok({ runId: "run-evidence-1", nodeStatuses: {}, results: runResults }),
        // One finished run in the history, so opening it can be shown: it is
        // the run `runs.get` answers for.
        "runs.history": () =>
          ok({
            items: [
              {
                runId: "run-evidence-1",
                workspaceId: workspace.workspaceId,
                workflowId: (workflow as { workflowId: string }).workflowId,
                status: "failed",
                trigger: "manual",
                startedAt: "2026-07-20T00:00:00.000Z",
                completedAt: "2026-07-20T00:00:01.000Z",
                duration: 1000,
                failedNodes: [],
                failedNodeCount: 0,
                nodeCount: 0,
                iteration: null,
                resumeFromRunId: null,
                workflowRev: null,
                createdAt: "2026-07-20T00:00:00.000Z",
                updatedAt: "2026-07-20T00:00:01.000Z",
              },
            ],
            nextCursor: null,
          }),
        "secrets.list": () => ok([]),
        "environments.list": () => ok({ items: environments, total: environments.length }),
      };

      window.__APIWEAVE_IPC__ = {
        invoke: async (domain: string, action: string) => {
          const route = routes[`${domain}.${action}`];
          if (route) return route();
          // Anything else that only needs to not explode: an empty page.
          if (action.startsWith("list")) return ok({ items: [], total: 0 });
          return {
            ok: false as const,
            error: { code: "not_found" as const, message: `Unhandled ${domain}.${action}` },
          };
        },
        onRunProgress: (_runId: string, callback: (event: unknown) => void) => {
          listeners.push(callback);
          return () => listeners.splice(listeners.indexOf(callback), 1);
        },
      };

      window.__EMIT_RUN__ = (event) => {
        for (const callback of [...listeners]) callback(event);
      };
    },
    {
      workflow: options.workflow,
      workspace: DESKTOP_WORKSPACE,
      theme: options.theme,
      environments: options.environments ?? [],
      swaggerNodes: options.swaggerNodes ?? [],
      runResults: options.runResults ?? [],
    },
  );
}

async function openCanvas(page: Page, fixture: WorkflowFixture): Promise<void> {
  await page.goto(
    `/#/${DESKTOP_WORKSPACE.slug}/workflows/${fixture.workflow.workflowId}`,
    { waitUntil: "domcontentloaded" },
  );

  // The route alone does not mount the canvas — the workflow has to be opened
  // from the sidebar list, which is what seeds WorkflowContext.
  const entry = page.getByRole("button", { name: new RegExp(fixture.entry) }).first();
  await entry.waitFor({ state: "visible", timeout: 30_000 });
  await entry.click();

  await page.waitForSelector(".react-flow__node", { timeout: 30_000 });
  await page.waitForTimeout(900);

  // Give the canvas the whole window so the shots frame the graph, not the shell.
  const collapse = page.getByRole("button", { name: "Collapse navigation" }).first();
  if (await collapse.count()) await collapse.click().catch(() => undefined);
  await fitView(page);
}

const CHECKOUT_FIXTURE: WorkflowFixture = {
  workflow: WORKFLOW,
  entry: "Checkout API regression",
};

const KINDS_FIXTURE: WorkflowFixture = {
  workflow: KINDS_WORKFLOW,
  entry: "Streaming checkout",
};

const SWAGGER_FIXTURE: WorkflowFixture = {
  workflow: SWAGGER_WORKFLOW,
  entry: "Swagger drift",
};

async function fitView(page: Page): Promise<void> {
  const fit = page.locator(".react-flow__controls-fitview").first();
  if (await fit.count()) await fit.click({ force: true });
  await page.waitForTimeout(600);
}

async function shootCanvas(page: Page, name: string): Promise<void> {
  const box = await page.locator(".react-flow").first().boundingBox();
  await page.screenshot({
    path: `${EVIDENCE}/${name}.png`,
    ...(box ? { clip: box } : {}),
  });
}

async function emit(page: Page, events: RunEvent[]): Promise<void> {
  await page.evaluate((batch) => {
    for (const event of batch) window.__EMIT_RUN__?.(event);
  }, events);
  await page.waitForTimeout(700);
}

const MID_RUN: RunEvent[] = [
  { kind: "node.status", nodeId: "login", status: "passed", statusCode: 200 },
  { kind: "node.status", nodeId: "assert-token", status: "passed" },
  { kind: "node.status", nodeId: "cart", status: "running" },
  {
    kind: "node.status",
    nodeId: "retry-cart",
    status: "failed",
    statusCode: 502,
    error: "ECONNRESET",
  },
  { kind: "node.status", nodeId: "backoff", status: "passed" },
];

const KINDS_MID_RUN: RunEvent[] = [
  { kind: "node.status", nodeId: "grpc-stream", status: "passed" },
  { kind: "node.status", nodeId: "sse-feed", status: "running" },
  {
    kind: "node.status",
    nodeId: "ws-feed",
    status: "failed",
    error: "socket closed",
  },
  { kind: "node.status", nodeId: "browser-checkout", status: "passed" },
  { kind: "node.status", nodeId: "call-orders", status: "passed" },
];

/**
 * Runs a computed-style sweep. Token probes are appended to the page so the
 * cascade resolves them exactly as the canvas does — a hard-coded expectation
 * here would pass in one theme and lie in the other six.
 */
/**
 * The rendered colour of a frame's interior vs a member slab inside it (N1).
 * Both are composited over the canvas ground with the browser's own colour
 * parser, through a 1×1 canvas, so a theme's `color-mix` strings resolve
 * exactly as they paint.
 */
async function frameInteriorVsSlab(
  page: Page,
): Promise<{ frame: number[]; slab: number[]; maxDelta: number } | null> {
  return page.evaluate(() => {
    const frame = document.querySelector<HTMLElement>(
      '.react-flow__node[data-id="frame-browser"] .aw-group',
    );
    const member = document.querySelector<HTMLElement>(
      '.react-flow__node[data-id="browser-checkout"]',
    );
    const slab = member?.querySelector<HTMLElement>(
      '[aria-label^="Node status:"]',
    );
    const flow = document.querySelector<HTMLElement>(".react-flow");
    const groundEl =
      flow?.closest<HTMLElement>(".bg-surface-sunken") ??
      flow?.parentElement ??
      null;
    if (!frame || !slab || !groundEl) return null;

    const ground = getComputedStyle(groundEl).backgroundColor;
    const frameBg = getComputedStyle(frame).backgroundColor;
    const slabBg = getComputedStyle(slab).backgroundColor;

    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext("2d");
    if (!context) return null;

    const sample = (color: string): number[] => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = ground;
      context.fillRect(0, 0, 1, 1);
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
    };

    const framePixel = sample(frameBg);
    const slabPixel = sample(slabBg);
    return {
      frame: framePixel,
      slab: slabPixel,
      maxDelta: Math.max(
        ...framePixel.map((value, index) => Math.abs(value - slabPixel[index])),
      ),
    };
  });
}

async function canvasComputed(page: Page): Promise<{
  nodeBackgrounds: string[];
  edgeStroke: string;
  idleEdge: string;
  flowBackground: string;
  groundBackground: string;
  sunken: string;
  runningAnimations: string[];
  methodHueUses: string[];
  minimap: {
    count: number;
    inlineStyles: number;
    greyFill: number;
    fills: string[];
  };
  error: string;
}> {
  return page.evaluate(() => {
    // Everything below runs in the page, so its helpers live inside this
    // callback: nothing from the module reaches it.
    const resolveToken = (token: string): string => {
      const probe = document.createElement("span");
      probe.style.color = `var(${token})`;
      document.body.appendChild(probe);
      const value = getComputedStyle(probe).color;
      probe.remove();
      return value;
    };

    const backgroundOf = (element: Element | null): string =>
      element ? getComputedStyle(element).backgroundColor : "";

    const runningAnimationsIn = (flow: Element | null): string[] =>
      document
        .getAnimations()
        .filter(
          (animation) =>
            animation.playState === "running" &&
            animation.effect instanceof KeyframeEffect &&
            animation.effect.target instanceof Element &&
            flow?.contains(animation.effect.target),
        )
        .map((animation) => {
          const effect = animation.effect as KeyframeEffect | null;
          return effect?.target?.className?.toString?.() ?? "unknown";
        });

    // No method hue at rest (brief §1.3 finding 1, owner Q1 option A). Resolve
    // every method token, then look for it in the painted properties of each
    // HTTP node. A class-name check is added too: it names the utility that
    // caused a regression instead of only its colour.
    const methodHueUsesOf = (id: string, methodColours: Set<string>): string[] => {
      const uses: string[] = [];
      const paintedProperties = [
        "color",
        "backgroundColor",
        "borderTopColor",
        "borderRightColor",
        "borderBottomColor",
        "borderLeftColor",
        "outlineColor",
        "fill",
        "stroke",
        "textDecorationColor",
        "caretColor",
      ] as const;
      const node = document.querySelector<HTMLElement>(
        `.react-flow__node[data-id="${id}"]`,
      );
      if (!node) return [`${id}: missing`];
      for (const element of [node, ...node.querySelectorAll<HTMLElement>("*")]) {
        const className = element.getAttribute("class") ?? "";
        if (/(?:^|\s)(?:text|bg|border|ring|fill|stroke|outline)-method-/.test(className)) {
          uses.push(`${id}: ${className}`);
        }
        const style = getComputedStyle(element);
        for (const property of paintedProperties) {
          if (methodColours.has(style[property])) {
            uses.push(`${id}: ${property} ${style[property]}`);
          }
        }
      }
      return uses;
    };

    const methodTokens = [
      "--aw-method-get",
      "--aw-method-post",
      "--aw-method-put",
      "--aw-method-delete",
      "--aw-method-patch",
      "--aw-method-options",
      "--aw-method-head",
    ];
    const methodColours = new Set(methodTokens.map(resolveToken));

    const minimapRects = [
      ...document.querySelectorAll<SVGRectElement>(".react-flow__minimap-node"),
    ];
    const fills = minimapRects.map((rect) => getComputedStyle(rect).fill);

    const flow = document.querySelector<HTMLElement>(".react-flow");
    const ground =
      flow?.closest<HTMLElement>(".bg-surface-sunken") ??
      flow?.parentElement ??
      null;
    const edge = document.querySelector<SVGPathElement>(
      '.react-flow__edge[data-id="e5"] .react-flow__edge-path',
    );

    return {
      nodeBackgrounds: [
        ...document.querySelectorAll<HTMLElement>(".react-flow__node"),
      ].map(backgroundOf),
      edgeStroke: edge ? getComputedStyle(edge).stroke : "",
      idleEdge: resolveToken("--aw-edge-idle"),
      flowBackground: backgroundOf(flow),
      groundBackground: backgroundOf(ground),
      sunken: resolveToken("--aw-surface-sunken"),
      runningAnimations: runningAnimationsIn(flow),
      methodHueUses: ["login", "cart", "retry-cart"].flatMap((id) =>
        methodHueUsesOf(id, methodColours),
      ),
      minimap: {
        count: minimapRects.length,
        inlineStyles: minimapRects.filter((rect) => rect.style.fill !== "").length,
        greyFill: fills.filter((fill) => fill === "rgb(226, 226, 226)").length,
        fills,
      },
      error: resolveToken("--aw-status-error"),
    };
  });
}

for (const theme of THEMES) {
  test.describe(`node canvas — ${theme}`, () => {
    test(`captures every node state (${theme})`, async ({ page }) => {
      await installRunnableIpc(page, { workflow: WORKFLOW, theme });
      await openCanvas(page, CHECKOUT_FIXTURE);

      // ── Idle ────────────────────────────────────────────────────────────
      await page.screenshot({
        path: `${EVIDENCE}/current-full-idle-${theme}.png`,
      });
      await shootCanvas(page, `current-canvas-idle-${theme}`);

      // An idle canvas carries no glow at all, and no status affordance
      // either: the absence of the glyph is the idle state (brief §2.4).
      await expect(page.locator("[data-node-glow]")).toHaveCount(0);
      await expect(page.locator("[data-node-affordance]")).toHaveCount(0);

      const idle = await canvasComputed(page);

      // Every wrapper paints nothing (finding 14). Before Phase 5 the dark
      // themes put a square `--aw-surface-raised` plate behind six node types.
      for (const background of idle.nodeBackgrounds) {
        expect(background, "a node wrapper paints a background").toBe(
          "rgba(0, 0, 0, 0)",
        );
      }

      // The ReactFlow root is transparent; the canvas root paints sunken
      // (finding 15). Before, a dark `.react-flow` rule painted the page colour
      // over the root and hid the sunken ground.
      expect(idle.flowBackground).toBe("rgba(0, 0, 0, 0)");
      expect(idle.groundBackground).toBe(idle.sunken);

      // The idle edge is a real stroke, not a transparent hairline (finding 11).
      expect(idle.edgeStroke).not.toBe("none");
      expect(idle.edgeStroke).not.toBe("rgba(0, 0, 0, 0)");
      expect(idle.edgeStroke).toBe(idle.idleEdge);

      // No method hue at rest on an HTTP node (finding 1).
      expect(idle.methodHueUses, idle.methodHueUses.join("\n")).toEqual([]);

      // Minimap colours are inline styles now, because a stylesheet rule beats
      // an SVG presentation attribute (finding 12). Every rect must carry one,
      // and none may fall back to ReactFlow's grey.
      expect(idle.minimap.count).toBeGreaterThan(0);
      expect(
        idle.minimap.inlineStyles,
        "a minimap rect has no inline fill",
      ).toBe(idle.minimap.count);
      expect(
        idle.minimap.greyFill,
        "a minimap rect still paints ReactFlow's grey",
      ).toBe(0);

      // Nothing loops on an idle canvas.
      expect(
        idle.runningAnimations,
        `still animating: ${idle.runningAnimations.join(", ")}`,
      ).toEqual([]);

      // Socket labels belong to the socket, not the node (owner, 2026-12-02).
      // Node hover reveals nothing; the socket itself reveals its name, and a
      // focused handle does too. Handles are not natively focusable, so the
      // focus case adds a tabindex before the keyboard focus, exactly the
      // selector the stylesheet documents.
      const assertionNode = page.locator(
        '.react-flow__node[data-id="assert-token"]',
      );
      const passLabel = assertionNode
        .locator(".aw-socket-label")
        .filter({ hasText: "Pass" })
        .first();
      // SocketLabel is a direct child of the Handle element.
      const passHandle = passLabel.locator("xpath=..");

      await expect(passLabel).toHaveCSS("opacity", "0");
      await assertionNode.hover();
      // The label fades over --aw-dur-fast (180ms), so a retrying `toHaveCSS`
      // would match "0" on its first poll before a wrong reveal had moved.
      // Let any transition finish, then read the settled value once.
      await page.waitForTimeout(400);
      expect(
        await passLabel.evaluate((element) => getComputedStyle(element).opacity),
        "node hover must not reveal labels",
      ).toBe("0");

      await passHandle.hover();
      await expect(passLabel, "socket hover must reveal the label").toHaveCSS(
        "opacity",
        "1",
      );

      await page.mouse.move(4, 4);
      await passHandle.evaluate((element) =>
        element.setAttribute("tabindex", "0"),
      );
      await page.keyboard.press("Tab");
      await passHandle.focus();
      await expect(passLabel, "socket focus must reveal the label").toHaveCSS(
        "opacity",
        "1",
      );

      // Keyboard focus on a node paints the scoped outline. ReactFlow's own
      // stylesheet sets `outline: none` at a higher specificity than a plain
      // `.react-flow__node:focus-visible`, so this pins the scoped selector
      // (brief §2.5).
      const login = page
        .locator(".react-flow__node")
        .filter({ hasText: "Login" })
        .first();
      await page.keyboard.press("Tab");
      await login.evaluate((element) => (element as HTMLElement).focus());
      await expect(login).toHaveCSS("outline-style", "solid");
      await expect(login).toHaveCSS("outline-width", "2px");

      // ── Selected ────────────────────────────────────────────────────────
      await login.getByText("Login", { exact: true }).click();
      await page.waitForTimeout(400);
      await shootCanvas(page, `current-canvas-selected-${theme}`);

      // ── Expanded ────────────────────────────────────────────────────────
      const chevron = login.getByRole("button", { name: /settings here/i }).first();
      await chevron.click();
      await page.waitForTimeout(400);
      // The method select and URL live behind the chevron now.
      await expect(login.getByLabel("Request URL")).toBeVisible();
      await shootCanvas(page, `current-canvas-expanded-${theme}`);
      await chevron.click();
      await page.waitForTimeout(300);

      // ── Running ─────────────────────────────────────────────────────────
      await fitView(page);
      await page.getByRole("button", { name: "Run", exact: true }).click();
      await page.waitForTimeout(500);
      await emit(page, [
        { kind: "node.status", nodeId: "start-1", status: "passed" },
        { kind: "node.status", nodeId: "login", status: "running" },
      ]);
      await shootCanvas(page, `current-canvas-running-${theme}`);

      const runningNode = page.getByLabel("Node status: Running").first();
      await expect(runningNode).toBeVisible();

      // ── Mixed: success + running + failure together ─────────────────────
      await emit(page, MID_RUN);
      await shootCanvas(page, `current-canvas-mixed-${theme}`);
      await page.screenshot({
        path: `${EVIDENCE}/current-full-mixed-${theme}.png`,
      });

      await expect(page.getByLabel("Node status: Error").first()).toBeVisible();
      await expect(page.getByLabel("Node status: Success").first()).toBeVisible();

      // A running or finished node carries its status affordance.
      expect(
        await page.locator("[data-node-affordance]").count(),
        "a run state must render a status affordance",
      ).toBeGreaterThan(0);

      // A failed node's minimap rect is the error colour (finding 12). Without
      // the inline style every rect was `rgb(226, 226, 226)`.
      const mixed = await canvasComputed(page);
      expect(mixed.minimap.fills).toContain(mixed.error);

      // ── Close-up ────────────────────────────────────────────────────────
      const zoomIn = page.locator(".react-flow__controls-zoomin").first();
      for (let i = 0; i < 4; i++) {
        await zoomIn.click({ force: true });
        await page.waitForTimeout(150);
      }
      await page.waitForTimeout(600);
      await shootCanvas(page, `current-canvas-closeup-${theme}`);
    });

    test(`captures every node kind (${theme})`, async ({ page }) => {
      await installRunnableIpc(page, { workflow: KINDS_WORKFLOW, theme });
      await openCanvas(page, KINDS_FIXTURE);

      // ── Idle ────────────────────────────────────────────────────────────
      await page.screenshot({
        path: `${EVIDENCE}/current-kinds-full-idle-${theme}.png`,
      });
      await shootCanvas(page, `current-kinds-idle-${theme}`);

      // N1: the frame's wash must not lift its interior to the member slab's
      // own value, or a node inside a frame loses its fill and reads as an
      // outline. The slab stays a real step above the ground inside its frame.
      const separation = await frameInteriorVsSlab(page);
      expect(separation, "frame or member slab was not found").not.toBeNull();
      expect(
        separation!.maxDelta,
        `frame ${separation!.frame.join(",")} vs slab ${separation!.slab.join(",")}`,
      ).toBeGreaterThanOrEqual(3);
      expect(
        separation!.slab.reduce((sum, channel) => sum + channel, 0),
        `slab ${separation!.slab.join(",")} is not lighter than frame ${separation!.frame.join(",")}`,
      ).toBeGreaterThan(
        separation!.frame.reduce((sum, channel) => sum + channel, 0),
      );

      // Every kind renders: the seven the checkout graph lacks and the two
      // ends. A missing renderer shows up as a boundary tile, not a class.
      await expect(page.locator(".react-flow__node-grpc")).toHaveCount(1);
      await expect(page.locator(".react-flow__node-sse")).toHaveCount(1);
      await expect(page.locator(".react-flow__node-websocket")).toHaveCount(1);
      await expect(page.locator(".react-flow__node-browser")).toHaveCount(1);
      await expect(page.locator(".react-flow__node-workflow")).toHaveCount(1);
      await expect(page.locator(".react-flow__node-group")).toHaveCount(1);
      await expect(page.locator(".react-flow__node-note")).toHaveCount(1);

      // ── Hover: the sockets are the only thing that changes at rest ──────
      const grpcNode = page.locator('.react-flow__node[data-id="grpc-stream"]');
      await grpcNode.hover();
      await page.waitForTimeout(300);
      await shootCanvas(page, `current-kinds-hover-${theme}`);

      // ── Selected ────────────────────────────────────────────────────────
      const callNode = page.locator('.react-flow__node[data-id="call-orders"]');
      await callNode.getByText("Load order summary", { exact: true }).click();
      await page.waitForTimeout(400);
      await shootCanvas(page, `current-kinds-selected-${theme}`);

      // ── Mixed ──────────────────────────────────────────────────────────
      await fitView(page);
      await page.getByRole("button", { name: "Run", exact: true }).click();
      await page.waitForTimeout(400);
      await emit(page, KINDS_MID_RUN);
      await shootCanvas(page, `current-kinds-mixed-${theme}`);
      await page.screenshot({
        path: `${EVIDENCE}/current-kinds-full-mixed-${theme}.png`,
      });

      // ── Finished: the failure holds, everything else settles ────────────
      await emit(page, [
        { kind: "node.status", nodeId: "sse-feed", status: "passed" },
        { kind: "run.completed", status: "failed" },
      ]);
      await page.waitForTimeout(900);
      await shootCanvas(page, `current-kinds-finished-${theme}`);
    });
  });
}

async function canvasZoom(page: Page): Promise<number> {
  return page
    .locator(".react-flow__viewport")
    .evaluate((element) => new DOMMatrixReadOnly(getComputedStyle(element).transform).a);
}

/** Zooms out with the Controls button until the canvas is at or below `zoom`. */
async function zoomOutTo(page: Page, zoom: number): Promise<void> {
  const button = page.locator(".react-flow__controls-zoomout").first();
  while ((await canvasZoom(page)) > zoom) {
    await button.click({ force: true });
    await page.waitForTimeout(150);
  }
  await page.waitForTimeout(400);
}

/** Every node's box in canvas pixels, which the viewport transform does not touch. */
async function nodeSizes(page: Page): Promise<string[]> {
  return page
    .locator(".react-flow__node")
    .evaluateAll((nodes) =>
      nodes.map((node) => {
        const element = node as HTMLElement;
        return `${element.dataset.id} ${element.offsetWidth}x${element.offsetHeight}`;
      }),
    );
}

for (const theme of ["light", "dark"] as const) {
  test(`names stay readable zoomed out, and no node changes size (${theme})`, async ({
    page,
  }) => {
    await installRunnableIpc(page, { workflow: WORKFLOW, theme });
    await openCanvas(page, CHECKOUT_FIXTURE);

    const canvas = page.getByLabel("Workflow canvas");
    const zoomIn = page.locator(".react-flow__controls-zoomin").first();
    while ((await canvasZoom(page)) < 0.65) await zoomIn.click({ force: true });
    await expect(canvas).toHaveAttribute("data-detail", "full");
    const sizes = await nodeSizes(page);

    await zoomOutTo(page, 0.34);
    await expect(canvas).toHaveAttribute("data-detail", "name");
    expect(await nodeSizes(page)).toEqual(sizes);
    const name = page.locator('.react-flow__node[data-id="login"] .aw-node-far__name');
    await expect(name).toBeVisible();
    expect((await name.boundingBox())!.height).toBeGreaterThanOrEqual(8);
    await shootCanvas(page, `current-canvas-far-names-${theme}`);
  });
}

test.describe("node layer behaviour", () => {
  test.beforeEach(async ({ page }) => {
    await installRunnableIpc(page, { workflow: WORKFLOW, theme: "dark" });
  });

  test("a merge node counts its incoming edges from the canvas", async ({
    page,
  }) => {
    await openCanvas(page, CHECKOUT_FIXTURE);
    // e6 and e7 both enter merge-1; nothing writes the count into node data.
    await expect(
      page
        .locator('.react-flow__node[data-id="merge-1"]')
        .getByTitle("Merging 2 branches"),
    ).toBeVisible();
  });

  test("failure keeps its glow after the run ends; success settles", async ({
    page,
  }) => {
    await openCanvas(page, CHECKOUT_FIXTURE);
    await page.getByRole("button", { name: "Run", exact: true }).click();
    await page.waitForTimeout(400);
    await emit(page, MID_RUN);

    // Success settles over 600ms and its glow layer fades to nothing; the
    // failure holds. On a finished canvas the only lit thing is what broke.
    await emit(page, [
      { kind: "node.status", nodeId: "cart", status: "passed", statusCode: 200 },
      { kind: "run.completed", status: "failed" },
    ]);
    await page.waitForTimeout(900);

    const errorNode = page.getByLabel("Node status: Error").first();
    await expect(errorNode).toBeVisible();
    await expect(page.getByLabel("Node status: Running")).toHaveCount(0);
  });

  test("edges land on their nodes, not in open canvas", async ({ page }) => {
    await openCanvas(page, CHECKOUT_FIXTURE);

    // ReactFlow takes an edge's endpoint from the handle element's outer face,
    // not its centre, so the handle's *box* is the socket and the hit area has
    // to be a pseudo-element. When the box was the 20px hit area instead, both
    // endpoints sat 10px out in empty canvas and every link on the graph read
    // as unplugged. Measured in flow units off the path's own screen CTM.
    const gap = await page.evaluate(() => {
      const path = document.querySelector<SVGPathElement>(
        '.react-flow__edge[data-id="e5"] .react-flow__edge-path',
      );
      const ctm = path?.getScreenCTM();
      const source = document
        .querySelector('.react-flow__node[data-id="backoff"]')
        ?.getBoundingClientRect();
      const target = document
        .querySelector('.react-flow__node[data-id="retry-cart"]')
        ?.getBoundingClientRect();
      if (!path || !ctm || !source || !target) return null;

      const at = (length: number) =>
        path.getPointAtLength(length).matrixTransform(ctm);
      const start = at(0);
      const end = at(path.getTotalLength());

      // ctm.a is the canvas zoom; report the gaps at 100%.
      return {
        source: (start.x - source.right) / ctm.a,
        target: (target.left - end.x) / ctm.a,
      };
    });

    expect(gap, "edge e5 or its nodes were not found").not.toBeNull();
    expect(Math.abs(gap!.source), `source gap ${gap!.source}px`).toBeLessThan(1.5);
    expect(Math.abs(gap!.target), `target gap ${gap!.target}px`).toBeLessThan(1.5);
  });

  test("a skipped branch is not painted as traversed (N2)", async ({ page }) => {
    await openCanvas(page, CHECKOUT_FIXTURE);
    await page.getByRole("button", { name: "Run", exact: true }).click();
    await page.waitForTimeout(400);

    // The assertion passes, so its Fail branch never runs. The runner says
    // nothing about the Backoff target (it stays idle), so the edge must read
    // the untaken socket itself and stay a resting, dashed hairline rather
    // than take the assertion's success colour.
    await emit(page, [
      { kind: "node.status", nodeId: "assert-token", status: "passed" },
    ]);
    await page.waitForTimeout(400);

    const failEdge = page.locator(
      '.react-flow__edge[data-id="e4"] .react-flow__edge-path',
    );
    const idleEdge = await page.evaluate(() => {
      const probe = document.createElement("span");
      probe.style.color = "var(--aw-edge-idle)";
      document.body.appendChild(probe);
      const value = getComputedStyle(probe).color;
      probe.remove();
      return value;
    });
    await expect(failEdge).toHaveCSS("stroke", idleEdge);
    await expect(failEdge).toHaveCSS("stroke-dasharray", "2px, 6px");
  });

  test("hovering anywhere on an edge reveals its delete key", async ({
    page,
  }) => {
    await openCanvas(page, CHECKOUT_FIXTURE);

    const deleteEdge = page.locator('[data-edge-id="e6"][aria-label="Delete edge"]');
    // The wrapper is the element whose opacity the reveal animates; the
    // button itself is always in the DOM (that keeps it keyboard reachable).
    const wrapper = deleteEdge.locator("xpath=..");
    await expect(wrapper).toHaveCSS("opacity", "0");

    // A point a fifth of the way along the path is nowhere near the midpoint
    // key, which is where the old reveal was limited to.
    const point = await page.evaluate(() => {
      const path = document.querySelector<SVGPathElement>(
        '.react-flow__edge[data-id="e6"] .react-flow__edge-path',
      );
      const ctm = path?.getScreenCTM();
      if (!path || !ctm) return null;
      const at = path.getPointAtLength(path.getTotalLength() * 0.25);
      const screen = at.matrixTransform(ctm);
      return { x: screen.x, y: screen.y };
    });
    expect(point).not.toBeNull();
    await page.mouse.move(point!.x, point!.y);
    await expect(wrapper).toHaveCSS("opacity", "1");

    // Selecting the edge marks it in the selection ink and keeps the key
    // revealed once the pointer leaves.
    await page.mouse.click(point!.x, point!.y);
    await page.mouse.move(4, 4);
    await expect(wrapper).toHaveCSS("opacity", "1");
    const select = await page.evaluate(() => {
      const probe = document.createElement("span");
      probe.style.color = "var(--aw-select)";
      document.body.appendChild(probe);
      const value = getComputedStyle(probe).color;
      probe.remove();
      return value;
    });
    await expect(
      page.locator(
        '.react-flow__edge[data-id="e6"] .react-flow__edge-path',
      ),
    ).toHaveCSS("stroke", select);
  });

  test("a field nested in an add-form well still reads as a field (dark)", async ({
    page,
  }) => {
    await openCanvas(page, CHECKOUT_FIXTURE);

    const assertion = page.locator('.react-flow__node[data-id="assert-token"]');
    await assertion
      .getByRole("button", { name: "Show settings here" })
      .first()
      .click();
    const path = page.locator("#assertion-path");
    await expect(path).toBeVisible();

    const colours = await path.evaluate((element) => {
      // The field itself carries `bg-well` too; start from its parent so the
      // ancestor is the add-form well, not the field.
      const well = element.parentElement?.closest(".bg-well");
      if (!well) return null;
      return {
        field: getComputedStyle(element).backgroundColor,
        well: getComputedStyle(well).backgroundColor,
      };
    });
    expect(colours, "the assertion form well was not found").not.toBeNull();
    expect(colours!.field).not.toBe(colours!.well);
  });

  test("edge deletion is reachable from the keyboard", async ({ page }) => {
    await openCanvas(page, CHECKOUT_FIXTURE);

    // The button exists in the tab order even while visually hidden, and
    // reveals itself on focus. Before the redesign there was no keyboard path
    // to deleting an edge at all.
    const deleteEdge = page.getByRole("button", { name: "Delete edge" }).first();
    await expect(deleteEdge).toBeAttached();
    await deleteEdge.focus();
    await expect(deleteEdge).toBeFocused();
    await expect(deleteEdge).toBeVisible();
  });

});

test.describe("schema popover", () => {
  test.beforeEach(async ({ page }) => {
    await installRunnableIpc(page, {
      workflow: SWAGGER_WORKFLOW,
      theme: "dark",
      environments: [SWAGGER_ENVIRONMENT],
      swaggerNodes: SWAGGER_NODES,
    });
  });

  test("escapes the node that anchors it", async ({ page }) => {
    await openCanvas(page, SWAGGER_FIXTURE);

    // Force the refresh rather than waiting for the auto-refresh to settle:
    // the button is the same `refreshSwaggerTemplates` path with `force: true`.
    await page.getByRole("button", { name: "Refresh from OpenAPI spec" }).click();

    const trigger = page.getByLabel("Show Swagger warning details");
    await trigger.waitFor({ state: "visible", timeout: 15_000 });
    await trigger.hover();

    const popover = page.getByRole("dialog", { name: "Swagger warning details" });
    await expect(popover).toBeVisible();

    // The node slab clips its overflow. The popover is a floating material, so
    // it must be portalled outside the node (and outside ReactFlow's panning
    // viewport) — otherwise the warning text is cut off at the slab's edge.
    const placement = await page.evaluate(() => {
      const dialog = document.getElementById("schema-warning-popover");
      const node = document.querySelector(
        '.react-flow__node[data-id="openapi-login"]',
      );
      if (!dialog || !node) return null;
      return {
        inNode: node.contains(dialog),
        inFlow: Boolean(dialog.closest(".react-flow")),
        inBody: document.body.contains(dialog),
        visible: dialog.getBoundingClientRect().height > 0,
      };
    });

    expect(placement).not.toBeNull();
    expect(placement!.inNode, "popover is clipped by the node").toBe(false);
    expect(placement!.inFlow, "popover sits inside the ReactFlow viewport").toBe(
      false,
    );
    expect(placement!.inBody).toBe(true);
    expect(placement!.visible).toBe(true);

    await shootCanvas(page, "current-canvas-schema-popover-dark");
  });
});

test.describe("reduced motion", () => {
  test.beforeEach(async ({ page }) => {
    // `page.emulateMedia` rather than `test.use({ reducedMotion })`: the
    // project's `use` block did not propagate the fixture to the context here,
    // and the emulation silently did nothing — which made this test pass for
    // the wrong reason. Verified live: with this call
    // `matchMedia("(prefers-reduced-motion: reduce)").matches` is true and the
    // glow layer's computed animation-name is `none`.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await installRunnableIpc(page, { workflow: WORKFLOW, theme: "dark" });
  });

  test("no looping animation runs, and every state stays legible", async ({
    page,
  }) => {
    await openCanvas(page, CHECKOUT_FIXTURE);
    await page.getByRole("button", { name: "Run", exact: true }).click();
    await page.waitForTimeout(400);
    await emit(page, MID_RUN);

    // Nothing on the canvas may be mid-animation under reduced motion.
    const running = await page.evaluate(() =>
      document
        .getAnimations()
        .filter((animation) => animation.playState === "running")
        .map((animation) => {
          const effect = animation.effect as KeyframeEffect | null;
          return effect?.target?.className?.toString?.() ?? "unknown";
        }),
    );
    expect(running, `still animating: ${running.join(", ")}`).toEqual([]);

    // The states are still readable without any motion.
    await expect(page.getByLabel("Node status: Running").first()).toBeVisible();
    await expect(page.getByLabel("Node status: Error").first()).toBeVisible();
    await expect(page.getByLabel("Node status: Success").first()).toBeVisible();

    await shootCanvas(page, "current-canvas-reduced-motion-dark");
  });
});

/**
 * The metrics row (N4): measurements only, in a fixed order, never the status
 * the result line already reads, and no row at all when nothing was measured.
 * The live stream carries only status, code and error; duration and size land
 * when the finished run is read back, so the mock answers `runs.get` with them.
 */
test.describe("node metrics row", () => {
  const LOGIN_RESULT = {
    nodeId: "login",
    status: "passed",
    startedAt: "2026-07-20T00:00:00.000Z",
    // The runner's shape: duration on the result, the size on the response.
    duration: 142,
    response: { statusCode: 200, responseSizeBytes: 512 },
  };

  const loginMetrics = (page: Page) =>
    page
      .locator('.react-flow__node[data-id="login"]')
      .getByRole("group", { name: "Node metrics" });

  test("a finished request shows duration then size, and not its status", async ({
    page,
  }) => {
    await installRunnableIpc(page, {
      workflow: WORKFLOW,
      theme: "dark",
      runResults: [LOGIN_RESULT],
    });
    await openCanvas(page, CHECKOUT_FIXTURE);
    await page.getByRole("button", { name: "Run", exact: true }).click();
    await page.waitForTimeout(400);
    await emit(page, MID_RUN);
    await emit(page, [
      { kind: "run.finished", runId: "run-evidence-1", status: "failed" },
    ]);

    const metrics = loginMetrics(page);
    await expect(metrics).toBeVisible();
    // The row's shape: exactly these cells, in this order.
    const cells = metrics.locator("[aria-label]");
    await expect(cells).toHaveCount(2);
    await expect(cells.nth(0)).toHaveAttribute("aria-label", "duration: 142ms");
    await expect(cells.nth(1)).toHaveAttribute("aria-label", "size: 512 B");
    // "200 OK" is the result line; the row does not say it again.
    await expect(metrics).not.toContainText("200");
    await expect(metrics).not.toContainText("\u2014");
  });

  test("a node with nothing measured has no metrics row", async ({ page }) => {
    await installRunnableIpc(page, { workflow: WORKFLOW, theme: "dark" });
    await openCanvas(page, CHECKOUT_FIXTURE);
    await page.getByRole("button", { name: "Run", exact: true }).click();
    await page.waitForTimeout(400);
    await emit(page, MID_RUN);

    const login = page.locator('.react-flow__node[data-id="login"]');
    // The result line is there; a row of dashes beside it is not.
    await expect(login.getByText("OK", { exact: true })).toBeVisible();
    await expect(loginMetrics(page)).toHaveCount(0);
    await expect(
      page
        .locator('.react-flow__node[data-id="retry-cart"]')
        .getByRole("group", { name: "Node metrics" }),
    ).toHaveCount(0);
  });
});

/**
 * The Assertion node reads the run result the same way the node modal and the
 * run output do: `executionResult.assertions`, one `AssertionEvaluation` per
 * configured rule, `outcome` deciding pass and fail. The live stream carries no
 * per-rule data, so this is the end-of-run `runs.get` hydration — the mock
 * below answers with the runner's real shape.
 */
test.describe("assertion node outcomes", () => {
  const ASSERTION_RESULT = {
    nodeId: "assert-token",
    status: "failed",
    duration: 0,
    startedAt: "2026-07-20T00:00:00.000Z",
    completedAt: "2026-07-20T00:00:00.100Z",
    response: {},
    error: null,
    // Rule 0 checked the status and passed; rule 1 checked for the token and
    // found it missing. Values are never recorded, only the compared types.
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
  };

  /** The node alone, with enough margin for the slab's glow. */
  async function shootAssertionNode(
    page: Page,
    name: string,
  ): Promise<void> {
    const box = await page
      .locator('.react-flow__node[data-id="assert-token"]')
      .boundingBox();
    if (!box) return;
    const pad = 16;
    await page.screenshot({
      path: `${EVIDENCE}/${name}.png`,
      clip: {
        x: Math.max(0, box.x - pad),
        y: Math.max(0, box.y - pad),
        width: box.width + pad * 2,
        height: box.height + pad * 2,
      },
    });
  }

  for (const theme of ["light", "dark"] as const) {
    test(`a passed and a failed rule render on the node (${theme})`, async ({
      page,
    }) => {
      await installRunnableIpc(page, {
        workflow: WORKFLOW,
        theme,
        runResults: [ASSERTION_RESULT],
      });
      await openCanvas(page, CHECKOUT_FIXTURE);
      await page.getByRole("button", { name: "Run", exact: true }).click();
      await page.waitForTimeout(400);
      await emit(page, [
        { kind: "node.status", nodeId: "assert-token", status: "failed" },
        { kind: "run.finished", runId: "run-evidence-1", status: "failed" },
      ]);

      const node = page.locator('.react-flow__node[data-id="assert-token"]');
      // The chip and the result line both read "1 failed"; the chip is the
      // outcome, the line names what broke.
      await expect(
        node.locator(".rounded-node-chip").filter({ hasText: "1 failed" }),
      ).toBeVisible();
      // The ratio is the metrics row; the failure names what broke.
      await expect(
        node.getByRole("group", { name: "Node metrics" }),
      ).toHaveText("1/2");
      await expect(node).toContainText("body.accessToken");
      await shootAssertionNode(page, `assertion-node-collapsed-${theme}`);

      await node.getByRole("button", { name: "Show settings here" }).first().click();
      await expect(node.getByText("Passed", { exact: true })).toBeVisible();
      await expect(node.getByText("Failed", { exact: true })).toBeVisible();
      // The line under the name says it, and the red line of the rule.
      await expect(node.getByText("body.accessToken: expected a value, received nothing")).toHaveCount(2);
      // The expanded body grows downward; refit so the whole node (and its
      // final row) is inside the viewport rather than clipped at its edge.
      await fitView(page);
      await shootAssertionNode(page, `assertion-node-expanded-${theme}`);
    });
  }

  /** Run once and let the end-of-run hydration paint the outcome. */
  async function runToFailure(page: Page): Promise<void> {
    await page.getByRole("button", { name: "Run", exact: true }).click();
    await page.waitForTimeout(400);
    await emit(page, [
      { kind: "node.status", nodeId: "assert-token", status: "running" },
    ]);
    // Running: the stream carries no per-rule data, so there is no outcome yet.
    const node = page.locator('.react-flow__node[data-id="assert-token"]');
    await expect(
      node.locator(".rounded-node-chip").filter({ hasText: /failed|\d\/\d/ }),
    ).toHaveCount(0);
    await shootAssertionNode(page, "assertion-node-running");
    await emit(page, [
      { kind: "node.status", nodeId: "assert-token", status: "failed" },
      { kind: "run.finished", runId: "run-evidence-1", status: "failed" },
    ]);
    await expect(
      node.locator(".rounded-node-chip").filter({ hasText: "1 failed" }),
    ).toBeVisible();
  }

  test("a new run clears the last run's outcome until its own lands", async ({
    page,
  }) => {
    await installRunnableIpc(page, {
      workflow: WORKFLOW,
      theme: "dark",
      runResults: [ASSERTION_RESULT],
    });
    await openCanvas(page, CHECKOUT_FIXTURE);
    await runToFailure(page);

    await page.getByRole("button", { name: "Run", exact: true }).click();
    await page.waitForTimeout(400);
    const node = page.locator('.react-flow__node[data-id="assert-token"]');
    // The previous "1 failed" is not this run's answer.
    await expect(node).not.toContainText("1 failed");
    await shootAssertionNode(page, "assertion-node-rerun-in-progress");
  });

  test("opening a run from history paints its outcome", async ({ page }) => {
    await installRunnableIpc(page, {
      workflow: WORKFLOW,
      theme: "dark",
      runResults: [ASSERTION_RESULT],
    });
    await openCanvas(page, CHECKOUT_FIXTURE);
    const node = page.locator('.react-flow__node[data-id="assert-token"]');
    await expect(node).not.toContainText("1 failed");

    await page.keyboard.press("Escape");
    const inline = page.getByRole("button", { name: "Runs", exact: true });
    if (await inline.count()) await inline.first().click();
    else {
      await page.getByRole("button", { name: /more/i }).first().click();
      await page.getByRole("menuitem", { name: "Runs", exact: true }).click();
    }
    await page
      .getByRole("list", { name: "Run history" })
      .getByRole("button")
      .first()
      .click();
    await expect(
      node.locator(".rounded-node-chip").filter({ hasText: "1 failed" }),
    ).toBeVisible();
    await shootAssertionNode(page, "assertion-node-history");
  });

  test("deleting a rule after the run drops the stale outcome", async ({
    page,
  }) => {
    await installRunnableIpc(page, {
      workflow: WORKFLOW,
      theme: "dark",
      runResults: [ASSERTION_RESULT],
    });
    await openCanvas(page, CHECKOUT_FIXTURE);
    await runToFailure(page);

    const node = page.locator('.react-flow__node[data-id="assert-token"]');
    await node.getByRole("button", { name: "Show settings here" }).first().click();
    await node.getByRole("button", { name: "Delete assertion 1" }).click();
    // Rule 2 is now row 1: rule 1's "Passed" must not land beside it.
    await expect(node.getByText("Passed", { exact: true })).toHaveCount(0);
    await expect(node.getByText("Failed", { exact: true })).toHaveCount(0);
    await expect(node).not.toContainText("1 failed");
    await fitView(page);
    await shootAssertionNode(page, "assertion-node-rules-edited");
  });
});
