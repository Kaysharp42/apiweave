import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { CALLS, ROUTER } from "../../core/host/__tests__/host_calls";
import { WEB_INVOKE_PATH } from "../../shared/constants/webInterface";
import { APP_SETTINGS_SECTIONS } from "../../src/constants/appSettingsSections";
import { TUTORIAL_LESSONS } from "../../src/constants/tutorials/curriculum";
import { bundleHost, startHostProgram, type HostProgram } from "../../core/host/__tests__/host_program";

/** The names of controls that lead to what this host does not have. */
const LEFT_OUT =
  /^Agents$|Git accounts|Sign in to (GitHub|GitLab)|MCP|^Updates|Check for updates|What.s new|^Install$|^Choose…$|Add CA certificate|Add client certificate|Copy sign-in link|Open in browser|Web interface|^Background|Hand to |Code folder|Choose folder|Create repository|^Reveal$/;

/** What no page of this host may say, lessons aside: a lesson may name a hidden page in passing. */
const NOT_SAID = /\bagents?\b|\bMCP\b|Electron|desktop app|client certificate/i;

/** The name the host gives the product is the only one said. The formats it reads and writes keep theirs. */
const OTHER_NAME = /(?<!Built on )APIWeave/;

/** What no lesson may tell its reader to do. */
const NOT_ASKED = /Choose folder…|Add client certificate|Add CA certificate|Open Settings → (Agents|MCP|Updates)|choose the Account|Choose the Account|desktop app (is|and)/;

const SHOWN_SETTINGS = ["getting-started", "appearance", "browser", "canvas", "network", "storage", "about"];
const HIDDEN_SETTINGS = ["agents", "background", "git-accounts", "mcp-server", "updates", "web-interface"];

let dir: string;
let program: HostProgram;

test.beforeAll(async () => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "apiweave-host-ui-")));
  await bundleHost(dir);
  // No Playwright browser is found, so the page has a missing Firefox to speak of on every machine.
  program = await startHostProgram(dir, path.join(dir, "data"), path.resolve("dist/renderer"), {
    PLAYWRIGHT_BROWSERS_PATH: path.join(dir, "no-browsers"),
  });
});

test.afterAll(async () => {
  program?.stop();
  await program?.exited;
  fs.rmSync(dir, { recursive: true, force: true });
});

/** Every call the page makes, the ones this host does not answer, what was refused and what was logged as an error. */
function watch(page: Page) {
  const seen = { calls: new Set<string>(), unanswered: new Set<string>(), refused: [] as string[], errors: [] as string[] };
  const made = (channel: string, answered: boolean): void => {
    seen.calls.add(channel);
    if (!answered) seen.unanswered.add(channel);
  };
  page.on("console", (message) => message.type() === "error" && seen.errors.push(`${page.url()}: ${message.text()}`));
  page.on("pageerror", (error) => seen.errors.push(`${page.url()}: ${error}`));
  // Privileged calls go over the event socket.
  page.on("websocket", (socket) => {
    socket.on("framesent", ({ payload }) => {
      const { channel } = JSON.parse(String(payload)) as { channel?: string };
      if (channel !== undefined) made(channel, CALLS.includes(channel));
    });
    socket.on("framereceived", ({ payload }) => {
      const answer = JSON.parse(String(payload)) as { ok?: boolean; message?: string };
      if (answer.ok === false) seen.refused.push(answer.message ?? "");
    });
  });
  // The router's calls are requests.
  page.on("request", (request) => {
    if (!request.url().endsWith(WEB_INVOKE_PATH)) return;
    const { domain, action } = JSON.parse(request.postData() ?? "{}") as { domain: string; action: string };
    // `app remember` is there only for a host that keeps what the page remembers, as this one does.
    made(`${domain} ${action}`, `${domain} ${action}` === "app remember" || ROUTER[domain]?.split(" ").includes(action) === true);
  });
  page.on("response", async (response) => {
    if (!response.url().endsWith(WEB_INVOKE_PATH)) return;
    const answer = (await response.json().catch(() => undefined)) as { ok?: boolean; error?: { message: string } } | undefined;
    if (!response.ok() || answer?.ok === false) seen.refused.push(`${response.request().postData()}: ${answer?.error?.message}`);
  });
  return seen;
}

async function nothingLeftOut(page: Page, where: string): Promise<void> {
  for (const role of ["button", "link", "switch", "menuitem", "option", "radio"] as const) {
    await expect(page.getByRole(role, { name: LEFT_OUT }), `${where}: ${role}`).toHaveCount(0);
  }
  await expect(page.locator("body"), where).not.toContainText(NOT_SAID);
  await expect(page.locator("body"), where).not.toContainText(OTHER_NAME);
  await expect(page, where).not.toHaveTitle(OTHER_NAME);
}

test("a host without the desktop app shows nothing it lacks, and calls nothing it lacks", async ({ page }) => {
  const seen = watch(page);
  await page.goto(program.link);
  await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();

  // What a new host opens on, before anything is made.
  await expect(page.getByRole("heading", { name: "Welcome to Zed" })).toBeVisible();
  await nothingLeftOut(page, "the first page");

  // A workspace with a workflow that ran, a project and a version history, made as the page would.
  const made = await page.evaluate(async () => {
    const bridge = window as unknown as {
      __APIWEAVE_IPC__: { invoke(domain: string, action: string, payload?: unknown): Promise<{ ok: boolean; data: never }> };
      __APIWEAVE_GIT__: { track(workspaceId: string): Promise<unknown> };
    };
    const invoke = async <T,>(domain: string, action: string, payload?: unknown): Promise<T> =>
      (await bridge.__APIWEAVE_IPC__.invoke(domain, action, payload)).data as T;
    const { workspaceId, slug } = await invoke<{ workspaceId: string; slug: string }>("workspaces", "create", { name: "Team", slug: "team" });
    const { workflowId } = await invoke<{ workflowId: string }>("workflows", "create", {
      workspaceId,
      name: "Sign in and list",
      nodes: [
        { nodeId: "start", type: "start", position: { x: 0, y: 0 } },
        { nodeId: "wait", type: "delay", position: { x: 260, y: 0 }, config: { duration: 10 } },
      ],
      edges: [{ edgeId: "e", source: "start", target: "wait" }],
    });
    const { collectionId } = await invoke<{ collectionId: string }>("projects", "create", { workspaceId, name: "Checkout" });
    await invoke("projects", "addWorkflow", { workspaceId, collectionId, workflowId });
    const { runId } = await invoke<{ runId: string }>("runs", "create", { workspaceId, workflowId });
    await invoke("runs", "wait", { workspaceId, runId, waitMs: 10_000 });
    await bridge.__APIWEAVE_GIT__.track(workspaceId);
    return { slug, collectionId };
  });
  await page.reload();
  const base = `${new URL(program.link).origin}/#/personal/${made.slug}`;
  const heading = () => page.getByRole("heading", { level: 1 }).first();
  const visit = async (at: string): Promise<void> => {
    await page.goto(`${base}/${at}`);
    await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
    await nothingLeftOut(page, at);
  };

  await test.step("home, a workflow, a project and the branch review", async () => {
    await visit("home");
    await page.getByRole("button", { name: /Checkout/ }).first().click();
    await page.getByRole("button", { name: /Sign in and list/ }).first().click();
    await page.getByRole("button", { name: "Open on canvas" }).click();
    await expect(page.locator(".react-flow__node")).toHaveCount(2);
    await nothingLeftOut(page, "the canvas");
    await visit(`projects/${made.collectionId}`);
    await expect(heading()).toContainText("Checkout");
    await nothingLeftOut(page, "the project");
    await visit("review");
    await page.goto(`${base}/workflows`);
    await page.getByRole("button", { name: "Version history", exact: true }).click();
    await expect(page.getByRole("dialog").getByRole("heading").first()).toBeVisible();
    await nothingLeftOut(page, "the versions of a workflow");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  await test.step("every settings page", async () => {
    // Outside a page everything is offered, so these are all the pages there are: a new one needs a decision.
    expect(Object.keys(APP_SETTINGS_SECTIONS).sort()).toEqual([...SHOWN_SETTINGS, ...HIDDEN_SETTINGS].sort());
    for (const section of [...SHOWN_SETTINGS, "environments", "secrets", "version-history"]) {
      await visit(`settings/${section}`);
      await expect(heading(), section).toBeVisible();
      await nothingLeftOut(page, section);
      await expect(page).toHaveURL(new RegExp(`settings/${section}$`));
    }
    // Under a name of its own the host's version comes first, and what it is built on stays said, with its licence.
    const { version } = JSON.parse(fs.readFileSync("package.json", "utf8")) as { version: string };
    await visit("settings/about");
    await expect(page.getByText("v1.2.3 · local-first API workflows")).toBeVisible();
    await expect(page.getByText(`Built on APIWeave ${version}, MIT licence`)).toBeVisible();
    await expect(page.getByRole("link", { name: "MIT licence" })).toBeVisible();
    for (const section of HIDDEN_SETTINGS) {
      await visit(`settings/${section}`);
      await expect(page, section).toHaveURL(/settings\/environments$/);
    }
    await visit("settings/updates/whats-new");
    await expect(page.getByRole("heading", { name: /What.s new/ })).toHaveCount(0);
    await visit("settings/browser");
    // No warning shows before the host has started and closed every browser it offers, which takes as
    // long as the machine takes: the check is over when it can be asked for again.
    await expect(page.getByRole("button", { name: "Check again" })).toBeEnabled({ timeout: 0 });
    await page.getByRole("button", { name: /^Browser:/ }).click();
    await page.getByRole("option", { name: /Playwright Firefox/ }).click();
    await expect(page.getByText("Playwright Firefox did not start")).toBeVisible();
    await nothingLeftOut(page, "a missing Firefox");
    await page.getByRole("button", { name: /^Browser:/ }).click();
    await page.getByRole("option", { name: /^Automatic/ }).click();
  });

  await test.step("every tutorial lesson, and the addresses of the hidden ones", async () => {
    // Outside a page every feature is offered, so this is the whole curriculum.
    for (const { id, title, destination, needs } of TUTORIAL_LESSONS) {
      await page.goto(`${base}/tutorials/${id}`);
      const hidden = needs !== undefined || (destination !== undefined && HIDDEN_SETTINGS.includes(destination.path));
      await expect(page.getByRole("heading", { name: hidden ? "Lesson not found" : title, exact: true }), id).toBeVisible();
      await expect(page.locator("body"), id).not.toContainText(NOT_ASKED);
    }
  });

  await test.step("the palette, the shortcuts and the workspace dialogs", async () => {
    await visit("workflows");
    await page.keyboard.press("Control+k");
    await expect(page.getByRole("dialog").getByRole("combobox")).toBeVisible();
    await expect(page.getByRole("dialog")).not.toContainText(/agent|MCP|account|update|background|web interface/i);
    await nothingLeftOut(page, "the palette");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.keyboard.press("?");
    await expect(page.getByRole("dialog").getByRole("heading").first()).toBeVisible();
    await expect(page.getByRole("dialog")).not.toContainText(/agent|update|account/i);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    for (const [item, title] of [["New workspace", "Create workspace"], ["Open from git…", "Open workspace from git"], ["New branch", /New branch/]] as const) {
      await page.keyboard.press("Control+Shift+b");
      await page.getByRole("button", { name: item, exact: true }).click();
      const dialog = page.getByRole("dialog", { name: title });
      await expect(dialog.getByRole("heading").first()).toBeVisible();
      await nothingLeftOut(page, item);
      await expect(dialog, item).not.toContainText(/GitHub or GitLab|account|code folder/i);
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
    }
    // A switch of branch is where the desktop app looks for an agent at work.
    await page.keyboard.press("Control+Shift+b");
    await page.getByRole("button", { name: "New branch", exact: true }).click();
    await page.getByRole("textbox", { name: "Branch name" }).fill("next");
    await page.getByRole("button", { name: "Create branch", exact: true }).click();
    await expect(page.getByRole("button", { name: "Switch workspace: Team, next branch" })).toBeVisible();
    await nothingLeftOut(page, "after a switch of branch");
  });

  await test.step("what the page remembers is with the host, also for a store read as the page starts", async () => {
    await visit("home");
    await page.getByRole("button", { name: "Collapse navigation" }).click();
    await expect.poll(() => fs.readFileSync(path.join(dir, "data.memory.json"), "utf8")).toContain('\\"collapseNavBar\\":true');
    expect(await page.evaluate(() => Object.keys(localStorage))).not.toContain("apiweave:v1:navigation");
    await page.reload();
    await expect(page.getByRole("button", { name: "Expand navigation" })).toBeVisible();
  });

  await test.step("the logo, opened by its address, runs and asks nothing", async () => {
    // A tab of its own: what its policy refuses is logged as an error.
    const logo = await page.context().newPage();
    // What the policy blocks never gets as far as a route.
    let reached = 0;
    await logo.route("http://outside.invalid/**", (route) => {
      reached += 1;
      return route.fulfill({ body: "" });
    });
    await logo.goto(`${new URL(program.link).origin}/apiweave.svg`, { waitUntil: "load" });
    await expect(logo.locator("circle")).toHaveCount(1);
    expect(await logo.evaluate(() => document.documentElement.getAttribute("data-ran"))).toBeNull();
    expect(reached).toBe(0);
    await logo.close();
  });

  // The walk was seen on both ways a call can go.
  expect(seen.calls).toContain("git:status");
  expect(seen.calls).toContain("workflows listItems");
  expect([...seen.unanswered]).toEqual([]);
  expect(seen.refused).toEqual([]);
  expect(seen.errors).toEqual([]);
});

test("a page that lost a host whose sign-ins end with it sends no sign-in to its port until the person asks", async ({ page }) => {
  const own = await startHostProgram(dir, path.join(dir, "lost"), path.resolve("dist/renderer"), { HOST_SIGN_INS_END_WITH_HOST: "1" });
  const reached: string[] = [];
  let asked = 0;
  // Something else on the port, which notes every request that carries a sign-in. A page may still
  // ask it for a font or an image, which carry none.
  const other = http.createServer((request, response) => {
    if (request.headers.authorization !== undefined) reached.push(`${request.method} ${request.url}`);
    if (request.url!.startsWith("/api/proof")) asked += 1;
    // It answers as a host that has shown itself would, with a proof it cannot make.
    response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ proof: "0".repeat(64) }));
  });
  other.on("upgrade", (request, socket) => {
    reached.push(`upgrade ${request.url}`);
    socket.destroy();
  });
  try {
    await page.goto(own.link);
    await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
    // Quiet first: a request already on its way cannot be called back.
    await page.waitForLoadState("networkidle");
    own.child.kill("SIGKILL");
    await own.exited;
    await new Promise<void>((resolve) => other.listen(Number(new URL(own.link).port), "127.0.0.1", resolve));

    const lost = page.getByText("Changes can't be saved. Run the program again.");
    await expect(lost).toBeVisible();
    // Several times as long as a page that retries by itself waits between tries.
    await page.waitForTimeout(7_000);
    expect(reached).toEqual([]);

    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByText("Something else answers at this address. Run the program again.")).toBeVisible();
    expect(asked).toBe(1);
    expect(reached).toEqual([]);

    // All of the message is there to read, also in the narrowest window: none of it scrolls out of sight.
    await page.setViewportSize({ width: 320, height: 640 });
    const content = page.locator("[data-sonner-toast] [data-content]").first();
    await expect.poll(() => content.evaluate((element) => element.scrollHeight - element.clientHeight)).toBe(0);
  } finally {
    own.child.kill("SIGKILL");
    other.closeAllConnections();
    other.close();
  }
});

test("a page of a host whose sign-ins last connects again by itself, only to the host that holds its sign-in", async ({ page }) => {
  const data = path.join(dir, "lasting");
  const own = await startHostProgram(dir, data, path.resolve("dist/renderer"));
  let again: HostProgram | undefined;
  const reached: string[] = [];
  const scripts: string[] = [];
  let asked = 0;
  const other = http.createServer((request, response) => {
    if (request.headers.authorization !== undefined) reached.push(`${request.method} ${request.url}`);
    if (request.url!.startsWith("/api/proof")) asked += 1;
    if (request.url!.endsWith(".js")) scripts.push(request.url!);
    response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ proof: "0".repeat(64) }));
  });
  other.on("upgrade", (request, socket) => {
    reached.push(`upgrade ${request.url}`);
    socket.destroy();
  });
  try {
    await page.goto(own.link);
    await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
    await page.waitForLoadState("networkidle");
    own.child.kill("SIGKILL");
    await own.exited;
    await new Promise<void>((resolve) => other.listen(Number(new URL(own.link).port), "127.0.0.1", resolve));
    await expect(page.getByText("Changes can't be saved until it is running again.")).toBeVisible();
    await expect.poll(() => asked).toBeGreaterThan(1);
    // A page that was not loaded while the host ran: its script would come from whatever answers.
    await page.getByRole("navigation", { name: "Main navigation" }).getByRole("button", { name: "Settings" }).click();
    await expect(page.getByText("This part was not loaded before the connection was lost.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Reload" })).toHaveCount(0);
    expect(scripts).toEqual([]);
    expect(reached).toEqual([]);

    other.closeAllConnections();
    await new Promise((resolve) => other.close(resolve));
    // The same program over the same data, on the same port.
    again = await startHostProgram(dir, data, path.resolve("dist/renderer"));
    expect(new URL(again.link).host).toBe(new URL(own.link).host);
    await expect(page.getByText("Changes can't be saved until it is running again.")).toBeHidden();
  } finally {
    own.child.kill("SIGKILL");
    again?.child.kill("SIGKILL");
    other.closeAllConnections();
    other.close();
  }
});

/** Makes a workspace with a two-step workflow and opens it, with auto-save off and one unsaved step added. */
async function leaveUnsaved(page: Page): Promise<void> {
  const slug = await page.evaluate(async () => {
    const ipc = (window as unknown as { __APIWEAVE_IPC__: { invoke: (d: string, a: string, p: unknown) => Promise<{ data: Record<string, string> }> } }).__APIWEAVE_IPC__;
    const call = async (domain: string, action: string, payload: unknown) => (await ipc.invoke(domain, action, payload)).data;
    await call("app", "remember", { key: "apiweave:v1:autoSaveEnabled", value: "false" });
    const { workspaceId, slug } = await call("workspaces", "create", { name: "Team", slug: "team" });
    const at = { x: 0, y: 0 };
    await call("workflows", "create", {
      workspaceId,
      name: "Flow",
      nodes: [
        { nodeId: "start", type: "start", position: at },
        { nodeId: "wait", type: "delay", position: { x: 260, y: 0 }, config: { duration: 10 } },
      ],
      edges: [{ edgeId: "e", source: "start", target: "wait" }],
    });
    return slug;
  });
  await page.reload();
  await page.goto(`${new URL(page.url()).origin}/#/personal/${slug}/workflows`);
  await page.getByText("Flow", { exact: true }).first().click();
  const nodes = page.locator(".react-flow__node");
  await nodes.nth(1).click();
  await page.keyboard.press("Control+c");
  await page.keyboard.press("Control+v");
  await expect(nodes).toHaveCount(3);
}

test("a tab that lost its host loads no script from its port, and its unsaved work can be downloaded", async ({ page }) => {
  const own = await startHostProgram(dir, path.join(dir, "unsaved"), path.resolve("dist/renderer"), { HOST_SIGN_INS_END_WITH_HOST: "1" });
  // The connection message has this button; the part that did not load has one of its own.
  const retry = page.getByRole("region", { name: /Notifications/ }).getByRole("button", { name: "Try again" });
  // Something else on the port, which answers every script with one of its own, and notes
  // what else than its API the page asks it for.
  const asked: string[] = [];
  let status: number | "silence" = "silence";
  const other = http.createServer((request, response) => {
    if (!request.url!.startsWith("/api/")) asked.push(request.url!);
    if (request.url!.endsWith(".js")) {
      response.writeHead(200, { "Content-Type": "text/javascript" }).end("window.__FOREIGN = 1; export default 1;");
    } else if (status !== "silence") response.writeHead(status).end();
  });
  let upgrades = 0;
  other.on("upgrade", (_request, socket) => {
    upgrades += 1;
    socket.destroy();
  });
  try {
    await page.goto(own.link);
    await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
    await leaveUnsaved(page);
    await page.waitForLoadState("networkidle");
    own.child.kill("SIGKILL");
    await own.exited;
    await new Promise<void>((resolve) => other.listen(Number(new URL(own.link).port), "127.0.0.1", resolve));
    await expect(page.getByText("Changes can't be saved.")).toBeVisible();

    // A page that was not loaded while the host ran.
    await page.getByRole("navigation", { name: "Main navigation" }).getByRole("button", { name: "Settings" }).click();
    await expect(page.getByText("This part was not loaded before the connection was lost.")).toBeVisible();
    // Nor a picture, nor a worker's script, which is not asked for as a page's part is.
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          new Image().src = "/picture.png";
          try {
            new Worker("/worker.js").onerror = () => resolve();
          } catch {
            resolve();
          }
          setTimeout(resolve, 2_000);
        }),
    );
    expect(asked).toEqual([]);
    expect(await page.evaluate(() => "__FOREIGN" in window)).toBe(false);
    await expect(page.getByRole("button", { name: "Reload" })).toHaveCount(0);

    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download unsaved changes" }).click();
    const file = JSON.parse(fs.readFileSync(await (await download).path(), "utf8")) as { workflow: { name: string; nodes: unknown[] } };
    expect([file.workflow.name, file.workflow.nodes.length]).toEqual(["Flow", 3]);

    // Takes the request and never answers: the page stops waiting, and can be asked again.
    await retry.click();
    await expect(page.getByRole("button", { name: "Trying…" })).toBeVisible();
    await expect(page.getByText("Zed does not answer.")).toBeVisible({ timeout: 20_000 });

    // An answer no host gives: something else, and no sign-in goes to it.
    status = 200;
    await retry.click();
    await expect(page.getByText("Something else answers at this address. Run the program again.")).toBeVisible();
    expect(upgrades).toBe(0);

    // A host that no longer takes this sign-in.
    status = 401;
    await retry.click();
    await expect(page.getByText("Zed did not accept this page's sign-in.")).toBeVisible();
    expect(upgrades).toBe(0);

    // The refusal of another name: the program was restarted, and no sign-in goes to it.
    status = 421;
    await retry.click();
    await expect(page.getByText("Zed was restarted")).toBeVisible();
    await expect(retry).toHaveCount(0);
    expect(upgrades).toBe(0);
  } finally {
    own.child.kill("SIGKILL");
    other.closeAllConnections();
    other.close();
  }
});
