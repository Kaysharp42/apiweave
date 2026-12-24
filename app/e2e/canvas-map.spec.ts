import { expect, test, type Page } from "@playwright/test";
import {
  DESKTOP_WORKFLOW,
  DESKTOP_WORKSPACE,
  installDesktopIpc,
} from "./fixtures/desktop";

/**
 * The Map layout on the real canvas: it draws cards and folded steps somewhere
 * else than they are saved, so what a save sends is what matters here.
 */

const WORKFLOW_ID = "wf-canvas-map";
const PATHS = ["users/1", "users/2", "users/3", "orders/1", "orders/2", "orders/3"];
const IDS = ["start-1", ...PATHS.map((_, i) => `request-${i}`), "end-1"];
const WORKFLOW = {
  ...DESKTOP_WORKFLOW,
  workflowId: WORKFLOW_ID,
  name: "Map wiring",
  nodes: [
    { nodeId: "start-1", type: "start", label: "Start", position: { x: 0, y: 0 }, config: {} },
    ...PATHS.map((path, i) => ({
      nodeId: `request-${i}`,
      type: "http-request",
      label: `Get ${path}`,
      position: { x: 360 * (i + 1), y: 0 },
      config: { method: "GET", url: `https://api.example.com/${path}` },
    })),
    { nodeId: "end-1", type: "end", label: "End", position: { x: 360 * 7, y: 0 }, config: {} },
  ],
  edges: IDS.slice(1).map((target, i) => ({
    edgeId: `edge-${i}`,
    source: IDS[i],
    target,
    sourceHandle: null,
    targetHandle: null,
    label: null,
  })),
};

interface SavedNode {
  readonly nodeId: string;
  readonly type: string;
  readonly label?: string;
  readonly position: { readonly x: number; readonly y: number };
}

async function savedNodes(page: Page): Promise<SavedNode[]> {
  return page.evaluate(() => JSON.parse(sessionStorage.getItem("e2e-workflow") ?? "null")?.nodes ?? []);
}

const positions = (nodes: readonly SavedNode[]) => nodes.map(({ nodeId, position }) => [nodeId, position]);

async function openCanvas(page: Page, workflow: unknown = WORKFLOW): Promise<void> {
  await installDesktopIpc(page, { workflow });
  // A workflow that keeps what is saved to it, across a reload.
  await page.addInitScript((initial) => {
    const bridge = window.__APIWEAVE_IPC__!;
    const invoke = bridge.invoke.bind(bridge);
    const stored = (): Record<string, unknown> & { rev: number } =>
      JSON.parse(sessionStorage.getItem("e2e-workflow") ?? "null") ?? initial;
    bridge.invoke = async (domain, action, payload) => {
      if (domain === "workflows" && action === "get") return { ok: true as const, data: stored() };
      if (domain === "workflows" && action === "update") {
        const patch = { ...(payload as Record<string, unknown>) };
        delete patch.expectedRevision;
        const current = stored();
        const next = { ...current, ...patch, workflowId: initial.workflowId, rev: current.rev + 1 };
        sessionStorage.setItem("e2e-workflow", JSON.stringify(next));
        return { ok: true as const, data: next };
      }
      return invoke(domain, action, payload);
    };
  }, workflow as typeof WORKFLOW);
  await openWorkflow(page);
}

async function openWorkflow(page: Page): Promise<void> {
  await page.goto(`/#/${DESKTOP_WORKSPACE.slug}/workflows/${WORKFLOW_ID}`, {
    waitUntil: "domcontentloaded",
  });
  const entry = page.getByRole("button", { name: /Map wiring/ }).first();
  await entry.waitFor({ state: "visible", timeout: 30_000 });
  await entry.click();
  await page.waitForSelector(".react-flow__node", { timeout: 30_000 });
}

async function command(page: Page, name: string): Promise<void> {
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox").fill(name);
  await page.getByRole("option", { name: new RegExp(name) }).first().click();
}

test("a map is a view: editing inside a chapter keeps every saved position, and leaving asks first", async ({
  page,
}) => {
  await openCanvas(page);
  await command(page, "Arrange as a map");

  const cards = page.locator(".aw-chapter-card");
  await expect(cards).toHaveCount(2);
  await expect.poll(async () => (await savedNodes(page)).filter((node) => node.type === "group").length).toBe(2);
  const arranged = positions(await savedNodes(page));

  await page.getByRole("button", { name: "Open Users" }).click();
  await page.locator('.react-flow__node[data-id="request-1"]').dblclick();
  await page.getByLabel("Node name").fill("Read one user");
  await page.keyboard.press("Control+s");
  await page.keyboard.press("Escape");
  await expect
    .poll(async () => (await savedNodes(page)).find((node) => node.nodeId === "request-1")?.label)
    .toBe("Read one user");
  expect(positions(await savedNodes(page))).toEqual(arranged);

  await page.reload();
  await openWorkflow(page);
  await expect(cards).toHaveCount(2);
  expect(positions(await savedNodes(page))).toEqual(arranged);

  // Found chapters would go, so it asks; keeping the map changes nothing.
  await command(page, "Arrange in rows");
  await expect(page.getByRole("heading", { name: "Remove 2 chapters?" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Keep the map" })).toBeFocused();
  await page.getByRole("button", { name: "Keep the map" }).click();
  await expect(cards).toHaveCount(2);

  // Renamed chapters are the user's own: nothing to lose, so nothing to ask.
  for (const name of ["Users", "Orders"]) {
    await page.getByRole("button", { name: `Chapter ${name}, double-click to rename` }).dblclick();
    await page.getByRole("textbox", { name: `Rename ${name}` }).fill(`My ${name}`);
    await page.keyboard.press("Enter");
  }
  await command(page, "Arrange in rows");
  await expect(cards).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /Remove .* chapter/ })).toHaveCount(0);
  await expect(page.locator(".react-flow__node-group")).toHaveCount(2);
});

test("deleting a step of a closed chapter from its editor removes it and its edges, and undo brings them back", async ({
  page,
}) => {
  const at = (x: number) => ({ x, y: 0 });
  await openCanvas(page, {
    ...WORKFLOW,
    canvasLayout: "map",
    nodes: [
      { nodeId: "start-1", type: "start", label: "Start", position: at(0), config: {} },
      { nodeId: "loose", type: "delay", label: "Wait", position: at(360), config: { duration: 1 } },
      { nodeId: "chapter", type: "group", label: "Sign in", position: at(720), config: { width: 800, height: 260 } },
      {
        nodeId: "review",
        type: "browser",
        label: "Check me",
        parentId: "chapter",
        position: { x: 40, y: 80 },
        config: { action: "needs-review", reason: "unsupported-check" },
      },
      { nodeId: "inside", type: "delay", label: "Then", parentId: "chapter", position: { x: 440, y: 80 }, config: { duration: 1 } },
    ],
    edges: [
      ["start-1", "loose"],
      ["loose", "review"],
      ["review", "inside"],
    ].map(([source, target]) => ({ edgeId: `${source}-${target}`, source, target })),
  });
  const saved = async () =>
    page.evaluate(() => {
      const workflow = JSON.parse(sessionStorage.getItem("e2e-workflow") ?? "null");
      return workflow && {
        nodes: workflow.nodes.map((node: { nodeId: string }) => node.nodeId).sort(),
        edges: workflow.edges.map((edge: { edgeId: string }) => edge.edgeId).sort(),
      };
    });
  await expect(page.locator(".aw-chapter-card")).toHaveCount(1);

  await page.locator('.react-flow__node[data-id="loose"]').dblclick();
  await page.getByRole("button", { name: "Next node" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click();

  await expect.poll(saved).toEqual({
    nodes: ["chapter", "inside", "loose", "start-1"],
    edges: ["start-1-loose"],
  });

  await page.keyboard.press("Control+z");
  await expect.poll(saved).toEqual({
    nodes: ["chapter", "inside", "loose", "review", "start-1"],
    edges: ["loose-review", "review-inside", "start-1-loose"],
  });
});
