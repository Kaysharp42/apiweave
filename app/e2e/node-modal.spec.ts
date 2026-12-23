import { expect, test, type Page } from "@playwright/test";
import {
  DESKTOP_WORKFLOW,
  DESKTOP_WORKSPACE,
  captureEvidence,
  installDesktopIpc,
  navigateDesktop,
  sidebarWorkflowButton,
} from "./fixtures/desktop";

const WORKFLOW_ID = "wf-node-modal";
const WORKFLOW = {
  ...DESKTOP_WORKFLOW,
  workflowId: WORKFLOW_ID,
  workspaceId: DESKTOP_WORKSPACE.workspaceId,
  name: "Node modal visual QA",
  description: "Playwright fixture for the HTTP request editor",
  nodes: [
    {
      nodeId: "request-users",
      type: "http-request",
      label: "Get users",
      position: { x: 240, y: 180 },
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
  edges: [],
} as const;

async function openNodeModal(page: Page): Promise<void> {
  await installDesktopIpc(page);
  await page.addInitScript(() => {
    localStorage.setItem("apiweave:v1:themePreference", "dark");
    localStorage.setItem("themePreference", "dark");
  });
  await page.addInitScript((workflow) => {
    const bridge = window.__APIWEAVE_IPC__;
    if (!bridge) return;
    const invoke = bridge.invoke;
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
    bridge.invoke = async (domain, action, payload) => {
      if (domain === "workflows" && action === "list") {
        return { ok: true as const, data: { items: [workflow], total: 1 } };
      }
      if (domain === "workflows" && action === "listItems") {
        return { ok: true as const, data: { items: [toItem({ ...workflow })], total: 1 } };
      }
      if (
        domain === "workflows" &&
        (action === "get" || action === "update")
      ) {
        return { ok: true as const, data: workflow };
      }
      return invoke(domain, action, payload);
    };
  }, WORKFLOW);

  await navigateDesktop(page, `/${DESKTOP_WORKSPACE.slug}/workflows/${WORKFLOW_ID}`);

  const workflowButton = sidebarWorkflowButton(page, "Node modal visual QA");
  const toggleSidebar = page.getByRole("button", { name: "Toggle sidebar" });
  let openedSidebar = false;
  // The shell and its workflow list are asynchronous, and at a width where the
  // sidebar is a drawer the workflow button only exists after the drawer opens.
  // Wait for whichever control this viewport offers before deciding.
  await workflowButton.or(toggleSidebar).first().waitFor({ state: "visible" });
  if (!(await workflowButton.isVisible())) {
    await toggleSidebar.click();
    openedSidebar = true;
  }
  await workflowButton.waitFor({ state: "visible" });
  await workflowButton.click();
  if (openedSidebar) {
    // The overlay is 248px wide and covers the whole window; the backdrop is
    // the full-viewport scrim behind it, so dismiss at a point to its right.
    await page.locator("[aria-hidden='true'].fixed.inset-0.z-40").click({
      position: { x: 300, y: 200 },
    });
  }

  const requestNode = page
    .locator(".react-flow__node")
    .filter({ hasText: "Get users" })
    .first();
  await expect(requestNode).toBeAttached();
  const nodeLabel = requestNode.getByText("Get users", { exact: true });
  // `isVisible()` was the wrong guard here: it reports that the label has a box
  // and is not hidden, never that something is drawn on top of it. The canvas
  // toolbar is absolutely positioned over the canvas, and at narrow viewports it
  // lands on this node — so the label was "visible", the real double-click was
  // intercepted, and the test spent its whole timeout retrying.
  //
  // A real double-click is the truer interaction, so it stays first; the
  // synthetic event is the fallback for when canvas chrome is in the way. This
  // test is about the modal, not about canvas hit-testing.
  try {
    await nodeLabel.dblclick({ timeout: 5_000 });
  } catch {
    await nodeLabel.dispatchEvent("dblclick");
  }
  await expect(page.getByLabel("Node name")).toBeVisible();
  // The panel scales and slides in; geometry read mid-transition comes from
  // whichever frame each read lands on. Headless UI marks every element it is
  // transitioning with `data-transition` and drops it once the transition ends.
  await expect(page.getByRole("dialog").locator("[data-transition]")).toHaveCount(0);
}

test.describe("NodeModal visual QA", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("uses one coherent request editor across every HTTP tab", async ({
    page,
  }) => {
    await openNodeModal(page);
    const dialog = page.getByRole("dialog");
    const tabs = dialog.getByRole("tab");

    await expect(tabs).toHaveCount(7);
    await expect(dialog.getByLabel("Request URL")).toHaveValue(
      "https://api.example.com/users",
    );

    const paramsBox = await dialog
      .getByRole("tab", { name: "Params" })
      .boundingBox();
    const authBox = await dialog
      .getByRole("tab", { name: "Auth" })
      .boundingBox();
    expect(paramsBox).not.toBeNull();
    expect(authBox).not.toBeNull();
    expect(Math.abs((paramsBox?.y ?? 0) - (authBox?.y ?? 0))).toBeLessThan(2);
    expect((authBox?.x ?? 0) - (paramsBox?.x ?? 0)).toBeGreaterThan(0);

    const methodSelect = dialog.getByRole("button", {
      name: "GET",
      exact: true,
    });
    await methodSelect.click();
    const methodMenu = dialog.getByRole("listbox");
    await expect(methodMenu).toBeVisible();
    const methodSelectBox = await methodSelect.boundingBox();
    const methodMenuBox = await methodMenu.boundingBox();
    expect(methodMenuBox?.x).toBe(methodSelectBox?.x);
    expect(methodMenuBox?.width).toBe(methodSelectBox?.width);
    await captureEvidence(page, "node-modal-method-menu-1440.png", {
      fullPage: false,
    });
    await dialog.getByRole("option", { name: "POST" }).click();

    await captureEvidence(page, "node-modal-params-1440.png", {
      fullPage: false,
    });

    await dialog.getByRole("tab", { name: "Auth" }).click();
    await expect(dialog.getByText("Authorization")).toBeVisible();
    const authSelect = dialog.getByRole("button", {
      name: "Auth type: None",
      exact: true,
    });
    await authSelect.click();
    await expect(dialog.getByRole("listbox")).toBeVisible();
    await dialog.getByRole("option", { name: "Bearer token" }).click();
    await expect(dialog.getByPlaceholder("{{secrets.API_TOKEN}}")).toBeVisible();
    await captureEvidence(page, "node-modal-auth-1440.png", {
      fullPage: false,
    });

    await dialog.getByRole("tab", { name: "Headers" }).click();
    await expect(dialog.getByText("Header rows")).toBeVisible();
    await captureEvidence(page, "node-modal-headers-1440.png", {
      fullPage: false,
    });

    await dialog.getByRole("tab", { name: "Body" }).click();
    await expect(dialog.getByRole("tab", { name: "Body" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(dialog.getByRole("tab", { name: "Params" })).toHaveAttribute(
      "aria-selected",
      "false",
    );
    await expect(dialog.getByText("Body type")).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: "Body type: JSON", exact: true }),
    ).toBeVisible();
    await expect(dialog.locator(".monaco-editor")).toBeVisible();
    const jsonEditorBox = await dialog.locator(".monaco-editor").boundingBox();
    await captureEvidence(page, "node-modal-body-json-1440.png", {
      fullPage: false,
    });

    await dialog
      .getByRole("button", { name: "Body type: JSON", exact: true })
      .click();
    await dialog.getByRole("option", { name: "Raw" }).click();
    const rawEditor = dialog.locator("textarea");
    await expect(rawEditor).toBeVisible();
    const rawEditorBox = await rawEditor.boundingBox();
    expect(rawEditorBox?.height).toBe(jsonEditorBox?.height);
    await captureEvidence(page, "node-modal-body-raw-1440.png", {
      fullPage: false,
    });

    await dialog.getByRole("button", { name: "Body type: Raw", exact: true }).click();
    await dialog.getByRole("option", { name: "Form-data" }).click();
    await expect(dialog.getByText("No form-data rows")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Add row" })).toBeVisible();
    await captureEvidence(page, "node-modal-body-form-data-1440.png", {
      fullPage: false,
    });

    await dialog
      .getByRole("button", { name: "Body type: Form-data", exact: true })
      .click();
    await dialog
      .getByRole("option", { name: "x-www-form-urlencoded" })
      .click();
    await expect(dialog.getByText("URL encoded fields")).toBeVisible();
    await captureEvidence(page, "node-modal-body-urlencoded-1440.png", {
      fullPage: false,
    });

    await dialog
      .getByRole("button", { name: "Body type: x-www-form-urlencoded", exact: true })
      .click();
    await dialog.getByRole("option", { name: "Binary" }).click();
    await expect(dialog.getByText("Binary file", { exact: true })).toBeVisible();
    await captureEvidence(page, "node-modal-body-binary-1440.png", {
      fullPage: false,
    });

    await dialog.getByRole("button", { name: "Body type: Binary", exact: true }).click();
    await dialog.getByRole("option", { name: "None" }).click();
    await expect(dialog.getByText("No request body")).toBeVisible();
    await captureEvidence(page, "node-modal-body-none-1440.png", {
      fullPage: false,
    });

    await dialog.getByRole("tab", { name: "Cookies" }).click();
    await expect(dialog.getByText("Cookie rows")).toBeVisible();
    await captureEvidence(page, "node-modal-cookies-1440.png", {
      fullPage: false,
    });

    await dialog.getByRole("tab", { name: "Settings" }).click();
    await expect(
      dialog.getByRole("tab", { name: "Settings" }),
    ).toHaveAttribute("aria-selected", "true");
    await expect(dialog.getByText("Store response as variables")).toBeVisible();

    await captureEvidence(page, "node-modal-settings-1440.png", {
      fullPage: false,
    });
  });
});

for (const viewport of [
  { name: "768", width: 768, height: 1024 },
  { name: "375", width: 375, height: 812 },
] as const) {
  test.describe(`NodeModal responsive QA at ${viewport.name}px`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("keeps tabs usable without horizontal page overflow", async ({
      page,
    }) => {
      await openNodeModal(page);
      const dialog = page.getByRole("dialog");

      await dialog.getByRole("tab", { name: "Body" }).click();
      await expect(dialog.getByText("Body type")).toBeVisible();
      await expect(dialog.getByRole("tab", { name: "Settings" })).toBeVisible();
      await expect(dialog.locator(".monaco-editor")).toBeVisible();

      if (viewport.width < 768) {
        await expect(
          page.getByRole("button", { name: "Show response" }),
        ).toBeVisible();
      } else {
        await expect(
          page.getByRole("button", { name: "Hide response" }),
        ).toBeVisible();
      }

      const hasHorizontalOverflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth,
      );
      expect(hasHorizontalOverflow).toBe(false);

      await captureEvidence(page, `node-modal-body-${viewport.name}.png`, {
        fullPage: false,
      });
    });
  });
}

test.describe("JSON body completion", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  // The provider's own tests own the matching and the ranges. What only a real
  // editor can show is that Monaco asks it at all: completions inside a JSON
  // string are off by default, so this is the check that the trigger survives.
  test("completes a {{…}} reference in the JSON editor", async ({ page }) => {
    await openNodeModal(page);
    const dialog = page.getByRole("dialog");

    await dialog.getByRole("tab", { name: "Body" }).click();
    await expect(dialog.locator(".monaco-editor")).toBeVisible();

    // Monaco owns its input; a click on a line is the only way to a caret.
    await dialog.locator(".view-lines .view-line").nth(1).click();
    await page.keyboard.press("Control+End");
    // Down to the bottom of the editor's box, which is where the widget was
    // being cut in half: the editor sits in an `overflow-hidden` border, and
    // Monaco renders the widget inside its own DOM unless told otherwise.
    for (let line = 0; line < 25; line += 1) await page.keyboard.press("Enter");
    await page.keyboard.type("{{uuid");

    const suggest = page.locator(".suggest-widget");
    await expect(suggest).toBeVisible();
    await expect(suggest.getByText("uuid()").first()).toBeVisible();

    // The invariant: the widget is laid out against the viewport, not against
    // the editor. `overflow-hidden` on an ancestor cannot clip a fixed box —
    // an absolutely-positioned one it cuts in half at the last line.
    expect(
      await suggest.evaluate((element) => getComputedStyle(element).position),
    ).toBe("fixed");
    const box = (await suggest.boundingBox())!;
    const editorBox = (await dialog.locator(".monaco-editor").boundingBox())!;
    expect(box.y + box.height).toBeGreaterThan(editorBox.y + editorBox.height);
    expect(box.height).toBeGreaterThan(20);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(
      page.viewportSize()!.height + 1,
    );

    await page.keyboard.press("Enter");
    await expect(dialog.locator(".view-lines")).toContainText("{{uuid()}}");
  });
});
