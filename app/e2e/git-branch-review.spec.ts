import { expect, test, type Page } from "@playwright/test";
import {
  DESKTOP_WORKFLOW,
  DESKTOP_WORKSPACE,
  installDesktopIpc,
  navigateDesktop,
} from "./fixtures/desktop";

/**
 * Review, merge, update, pull request and deletion of a branch, against a fake
 * git bridge: `__branch__` holds what it answers, and `__gitCalls__` what it
 * was asked.
 */

interface FakeBranch {
  fingerprint: string;
  behind: number;
  extraChange: boolean;
  merged: boolean;
  /** Holds the refreshing review, and what it then finds the branch behind by. */
  fetch?: { gate: Promise<void>; behind: number };
  release: () => void;
  /** Answers given in order by each method, before the default success. */
  answers: Record<string, unknown[]>;
  announce: (patch?: object) => void;
  /** An agent is at work on the open branch, and has just taken the workspace to it. */
  agentTakes: () => void;
  settle: () => Promise<boolean>;
  settleEnded: () => void;
  /** The agent opens a branch that exists already, under an open settle. */
  agentOpens: () => void;
  /** The branch opened lacks the open workflow, and the app is told it is gone. */
  lose: () => void;
  imports: () => void;
  /** The branch the linked code folder is on. */
  codeBranch: string;
}

declare global {
  interface Window {
    __branch__: FakeBranch;
  }
}

const BRANCH = "feat/checkout-v2";

async function installBranchBridge(
  page: Page,
  options: {
    readonly answers?: Record<string, unknown[]>;
    readonly behind?: number;
    readonly merged?: boolean;
    /** The fetch waits for `__branch__.release()` and then finds this. */
    readonly fetchedBehind?: number;
  } = {},
): Promise<void> {
  await installDesktopIpc(page);
  await page.addInitScript(
    ({ workspaceId, workflowId, branch, answers, behind, merged, fetchedBehind }) => {
      let status = {
        workspaceId,
        tracked: true,
        mode: "auto",
        remoteUrl: "https://github.com/acme/api-tests.git",
        branch,
        baseBranch: "main",
        account: null,
        state: "idle",
        lastError: null,
        readOnly: false,
        incoming: 0,
        outgoing: 0,
        uncommitted: false,
        lastSyncedAt: "2026-10-20T08:30:00.000Z",
        lastCommit: null,
        unrelatedHistory: false,
      };
      const listeners = new Set<(next: unknown) => void>();
      const push = (patch: object) => {
        status = { ...status, ...patch };
        listeners.forEach((listener) => listener(status));
      };
      const fake: FakeBranch = {
        fingerprint: "content-1",
        behind,
        extraChange: false,
        merged,
        release: () => undefined,
        answers,
        announce: (patch = {}) => push(patch),
      };
      if (fetchedBehind !== null) {
        const gate = new Promise<void>((resolve) => (fake.release = resolve));
        fake.fetch = { gate, behind: fetchedBehind };
      }
      let working = false;
      const agentListeners: Array<(change: object) => void> = [];
      const agentChanged = (change: object) =>
        agentListeners.forEach((listener) => listener(change));
      fake.agentOpens = () =>
        agentChanged({
          workspaceId,
          agent: "claude-code",
          branch: "fix/vat",
          previousBranch: branch,
          created: false,
          merged: false,
        });
      fake.agentTakes = () => {
        working = true;
        agentChanged({
          workspaceId,
          agent: "claude-code",
          branch,
          previousBranch: "main",
          created: true,
        });
      };
      // The import's announcement, and reads, of a branch that lacks the workflow.
      const workflowListeners = new Set<(event: object) => void>();
      const ipc = window.__APIWEAVE_IPC__ as unknown as {
        invoke: (domain: string, action: string, payload: unknown) => Promise<unknown>;
        onWorkflowChanged: (listener: (event: object) => void) => () => void;
      };
      const invoke = ipc.invoke;
      let lacking = false;
      ipc.invoke = async (domain, action, payload) =>
        lacking && domain === "workflows" && (action === "get" || action === "update")
          ? { ok: false, error: { code: "not_found", message: "no such workflow" } }
          : invoke(domain, action, payload);
      ipc.onWorkflowChanged = (listener) => {
        workflowListeners.add(listener);
        return () => workflowListeners.delete(listener);
      };
      // Main's changes imported into the open branch: a newer revision.
      let imported = 0;
      const before = ipc.invoke;
      ipc.invoke = async (domain, action, payload) => {
        const result = (await before(domain, action, payload)) as {
          ok: boolean;
          data?: { rev: number };
        };
        if (domain !== "workflows" || !result.ok || imported === 0) return result;
        const rev = result.data!.rev + imported;
        const { expectedRevision } = payload as { expectedRevision?: number };
        if (action === "update" && expectedRevision !== rev)
          return { ok: false, error: { code: "conflict", message: "revision conflict" } };
        return { ...result, data: { ...result.data, rev } };
      };
      fake.imports = () => void (imported += 1);
      fake.lose = () => {
        lacking = true;
        workflowListeners.forEach((listener) =>
          listener({ kind: "delete", workspaceId, workflowId }),
        );
      };
      window.__branch__ = fake;
      // The code folder, once linked, and the branches made here.
      let linked = false;
      const made: string[] = [];
      fake.codeBranch = branch;
      const codeFolder = () =>
        linked
          ? { folder: "C:/code/shop-api", branch: fake.codeBranch, onMain: false, problem: null }
          : null;
      window.__gitCalls__ = [];
      const answer = (method: string, args: unknown[]) => {
        window.__gitCalls__.push([method, ...args]);
        return fake.answers[method]?.shift() as Record<string, unknown> | undefined;
      };
      const change = (name: string, path: string, recordId: string) => ({
        kind: "workflow",
        change: "changed",
        name,
        path,
        recordId,
        lastRun: null,
      });
      window.__APIWEAVE_GIT__ = {
        status: async () => status,
        codeFolder: async () => codeFolder(),
        chooseCodeFolder: async () => {
          linked = true;
          return codeFolder();
        },
        clearCodeFolder: async () => void (linked = false),
        codePullRequest: async () =>
          linked
            ? {
                provider: "gitlab",
                number: 482,
                state: "merged",
                mergedAt: new Date(Date.now() - 12 * 60_000).toISOString(),
                repository: "acme/shop-api",
                url: "https://gitlab.com/acme/shop-api/-/merge_requests/482",
              }
            : null,
        createBranch: async (_id: string, name: string, from: string) => {
          answer("createBranch", [name, from]);
          made.push(name);
          push({ branch: name });
          return status;
        },
        statusAll: async () => [status],
        agentAtWork: async () =>
          working
            ? {
                agent: "claude-code",
                at: new Date(Date.now() - 20_000).toISOString(),
                workflowName: "Checkout with Apple Pay",
              }
            : null,
        onAgentBranch: (listener: (change: object) => void) => {
          agentListeners.push(listener);
          return () => agentListeners.splice(agentListeners.indexOf(listener), 1);
        },
        onEditsSettleRequested: (handler: (id: string) => Promise<boolean>) => {
          fake.settle = () => handler(workspaceId);
          return () => undefined;
        },
        onEditsSettleEnded: (listener: (id: string) => void) => {
          fake.settleEnded = () => listener(workspaceId);
          return () => undefined;
        },
        onStatusChanged: (listener: (next: unknown) => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        listAccounts: async () => ({ accounts: [], clis: [], problems: [] }),
        pendingChanges: async () => [],
        listBranches: async () => [
          { name: "main", local: true, lastAuthor: "Ada", lastCommitAt: "" },
          { name: branch, local: true, lastAuthor: "Ada", lastCommitAt: "" },
          { name: "spike", local: true, lastAuthor: "Sara", lastCommitAt: "" },
          ...made.map((name) => ({ name, local: true, lastAuthor: "Ada", lastCommitAt: "" })),
        ],
        branchReview: async (_id: string, refresh?: boolean) => {
          if (refresh && fake.fetch !== undefined) {
            await fake.fetch.gate;
            fake.behind = fake.fetch.behind;
          }
          return {
          ok: true,
          review: {
            workspaceId,
            branch,
            baseBranch: "main",
            fingerprint: fake.fingerprint,
            changes: [
              change("Desktop smoke workflow", "workflows/smoke.json", workflowId),
              ...(fake.extraChange ? [change("Refund an order", "workflows/refund.json", "refund")] : []),
            ],
            files: fake.extraChange ? [{ path: "scripts/ci.sh", change: "added" }] : [],
            secrets: [],
            behind: fake.behind,
            canMerge: !fake.merged,
            merged: fake.merged,
            upgradesBase: false,
          },
          };
        },
        switchBranch: async (_id: string, name: string) => {
          answer("switchBranch", [name]);
          push({ branch: name });
          return status;
        },
        syncNow: async (_id: string, request?: object) => {
          const patch = answer("syncNow", [request ?? null]);
          if (patch?.["pulls"] === true) {
            fake.fingerprint = "content-pulled";
            fake.extraChange = true;
          }
          push(patch ?? { state: "idle", lastError: null });
          return status;
        },
        mergeIntoBase: async (_id: string, request: object) => {
          const refused = answer("mergeIntoBase", [request]);
          // Pushed, but main could not be opened: the branch stays open, merged.
          if (refused?.["ok"] === true) {
            fake.merged = true;
            fake.fingerprint = "content-merged";
            push({});
          }
          if (refused !== undefined) return refused;
          push({ branch: "main" });
          return { ok: true, status, opened: true, deleted: true, notice: null };
        },
        updateFromBase: async () => {
          answer("updateFromBase", []);
          push({ state: "merging", fromBranch: "main" });
          return { ok: true, status };
        },
        abandonMerge: async () => {
          push({ state: "diverged", fromBranch: undefined });
          return status;
        },
        pullRequestPage: async () => {
          const refused = answer("pullRequestPage", []);
          if (refused !== undefined) return refused;
          return { ok: true, url: "https://github.com/acme/api-tests/compare" };
        },
        deleteBranch: async (_id: string, name: string, extra?: object) =>
          answer("deleteBranch", [name, extra ?? null]) ?? { ok: true, status },
        mergeState: async () => ({
          fromBranch: "main",
          picks: [],
          notes: [],
          conflicts: [
            {
              kind: "workflow",
              recordId: workflowId,
              name: "Desktop smoke workflow",
              path: "name",
              base: "Smoke",
              ours: "Smoke v2",
              theirs: "Smoke on main",
            },
          ],
        }),
        mergeRecordCommits: async () => [],
        saveMergePicks: async () => ({ conflicts: [], picks: [], notes: [] }),
        resolveMerge: async () => {
          answer("resolveMerge", []);
          fake.behind = 0;
          fake.fingerprint = "content-after-update";
          push({ state: "idle", fromBranch: undefined });
          return status;
        },
      } as unknown as typeof window.__APIWEAVE_GIT__;
    },
    {
      workspaceId: DESKTOP_WORKSPACE.workspaceId,
      workflowId: DESKTOP_WORKFLOW.workflowId,
      branch: BRANCH,
      answers: options.answers ?? {},
      behind: options.behind ?? 0,
      merged: options.merged ?? false,
      fetchedBehind: options.fetchedBehind ?? null,
    },
  );
}

const calls = (page: Page, method: string) =>
  page.evaluate((name) => window.__gitCalls__.filter(([call]) => call === name), method);

async function openReview(page: Page): Promise<void> {
  await navigateDesktop(page, "/personal/personal/review");
  await expect(page.getByRole("list", { name: "Checks" })).toBeVisible({ timeout: 20_000 });
}

const merge = (page: Page) => page.getByRole("button", { name: "Merge into main" });

test("merges the content on screen, and waits to be looked at when it changes", async ({ page }) => {
  await installBranchBridge(page);
  await openReview(page);

  await page.evaluate(() => {
    window.__branch__.fingerprint = "content-2";
    window.__branch__.extraChange = true;
    window.__branch__.announce();
  });
  await expect(page.getByText("This branch changed while you were looking.")).toBeVisible();
  await expect(merge(page)).toBeDisabled();
  await expect(page.getByText("Refund an order")).toHaveCount(0);

  await page.getByRole("button", { name: "Show the changes" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Refund an order" })).toContainText(
    "New since you looked",
  );
  await expect(
    page.getByRole("region", { name: "Other files" }).getByRole("listitem"),
  ).toContainText("scripts/ci.sh");

  // Main moving changes the fingerprint and nothing in the list.
  await page.evaluate(() => {
    window.__branch__.fingerprint = "content-3";
    window.__branch__.announce();
  });
  await expect(page.getByText("Something changed that APIWeave can't point to.")).toBeVisible();
  await expect(merge(page)).toBeDisabled();
  await page.getByRole("button", { name: "Check again" }).click();
  await merge(page).click();

  // Back on main; with no tab open the canvas route gives way to Home.
  await expect(page).toHaveURL(/\/(workflows|home)$/);
  expect(await calls(page, "mergeIntoBase")).toEqual([
    ["mergeIntoBase", { deleteBranch: true, fingerprint: "content-3" }],
  ]);
});

test("asks for the author and repeats the merge, then offers a pull request when the push is refused", async ({ page }) => {
  await installBranchBridge(page, {
    answers: {
      mergeIntoBase: [
        { ok: false, code: "author_needed", message: "Git needs your name and email." },
        { ok: false, code: "push_refused", message: "github.com does not let you push to main." },
      ],
    },
  });
  await openReview(page);

  await merge(page).click();
  await page.getByLabel("Your name").fill("Ada");
  await page.getByLabel("Your email address").fill("ada@example.invalid");
  await page.getByRole("button", { name: "Save and commit" }).click();

  await expect(page.getByText("github.com does not let you push to main.")).toBeVisible();
  await expect(merge(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Open pull request" }).click();

  await expect(page.getByText("Pull request page opened in your browser")).toBeVisible();
  expect((await calls(page, "mergeIntoBase"))[1]?.[1]).toEqual({
    deleteBranch: true,
    fingerprint: "content-1",
    identity: { name: "Ada", email: "ada@example.invalid" },
  });
  expect(await calls(page, "pullRequestPage")).toHaveLength(1);
});

test("settles an update's conflicts under the branches' names and returns to the review", async ({ page }) => {
  await installBranchBridge(page, { behind: 2 });
  await openReview(page);

  await page.getByRole("button", { name: "Update from main" }).click();
  await expect(page.getByRole("heading", { name: `Update ${BRANCH} from main` })).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel update" })).toBeVisible();
  await expect(page.getByText(/\bYours\b|\bRemote\b/)).toHaveCount(0);
  await page.getByRole("button", { name: "Take the main copy of Name in Desktop smoke workflow" }).click();
  await page.getByRole("button", { name: "Finish update" }).click();

  await expect(merge(page)).toBeEnabled();
  await expect(page).toHaveURL(/\/review$/);
});

test("deletes a branch from the switcher only after naming what would be lost", async ({ page }) => {
  const unmerged = (confirm: string) => ({
    ok: false,
    code: "unmerged",
    message: "spike holds work that is not on main.",
    confirm,
  });
  await installBranchBridge(page, {
    answers: { deleteBranch: [unmerged("tip-1"), unmerged("tip-2")] },
  });
  await openReview(page);

  await page.keyboard.press("Control+Shift+B");
  const search = page.getByRole("combobox", { name: "Find or create a branch" });
  await search.fill("spike");
  await search.press("Tab");
  await expect(page.getByRole("button", { name: "Delete branch spike" })).toBeFocused();
  await page.keyboard.press("Enter");

  await page.getByRole("button", { name: "Delete branch", exact: true }).click();
  await expect(page.getByText(/Deleting it loses that work and the runs made on this branch/)).toBeVisible();
  await page.getByRole("button", { name: "Delete anyway" }).click();
  await expect(page.getByText(/The branch changed since you were asked/)).toBeVisible();
  await page.getByRole("button", { name: "Delete anyway" }).click();

  await expect(page.getByText("spike was deleted")).toBeVisible();
  expect((await calls(page, "deleteBranch")).map((call) => call[2])).toEqual([
    null,
    { confirm: "tip-1" },
    { confirm: "tip-2" },
  ]);
});

test("offers only to delete a branch whose work is already on main, opening main first", async ({ page }) => {
  await installBranchBridge(page, { merged: true });
  await navigateDesktop(page, "/personal/personal/review");
  await expect(page.getByText("This branch's work is already on main.")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: /merge/i }).filter({ hasText: /Finish|into/ })).toHaveCount(0);

  await page.getByRole("button", { name: "Delete branch…" }).click();
  await page.getByRole("button", { name: "Delete branch", exact: true }).click();

  await expect(page.getByText(`${BRANCH} was deleted`)).toBeVisible();
  expect((await page.evaluate(() => window.__gitCalls__)).map(([method]) => method)).toEqual([
    "switchBranch",
    "deleteBranch",
  ]);
});

test("forgets a refusal once the page is left", async ({ page }) => {
  await installBranchBridge(page, {
    answers: { mergeIntoBase: [{ ok: false, code: "push_refused", message: "No pushing to main." }] },
  });
  await openReview(page);
  await merge(page).click();
  await expect(page.getByText("No pushing to main.").first()).toBeVisible();

  await navigateDesktop(page, "/personal/personal/home");
  await expect(page.getByRole("list", { name: "Checks" })).toHaveCount(0);
  await navigateDesktop(page, "/personal/personal/review");
  await expect(merge(page)).toBeEnabled();

  // New work while the page is up puts Merge back too.
  await page.evaluate(() => {
    window.__branch__.answers["mergeIntoBase"] = [{ ok: false, code: "push_refused", message: "Still no." }];
  });
  await merge(page).click();
  await expect(merge(page)).toHaveCount(0);
  await page.evaluate(() => {
    window.__branch__.fingerprint = "content-2";
    window.__branch__.extraChange = true;
    window.__branch__.announce();
  });
  await expect(page.getByRole("main").getByText("Still no.")).toBeVisible();
  await page.getByRole("button", { name: "Show the changes" }).click();
  await expect(merge(page)).toBeEnabled();
});

test("asks for the author a sync needs, syncs again and lets the merge go on", async ({ page }) => {
  await installBranchBridge(page, {
    answers: {
      mergeIntoBase: [{ ok: false, code: "branch_diverged", message: "Sync it first." }],
      syncNow: [{ state: "error", lastError: { code: "identity_missing", message: "Author identity unknown" } }],
    },
  });
  await openReview(page);
  await merge(page).click();
  await page.getByRole("button", { name: "Sync", exact: true }).click();

  await page.getByLabel("Your name").fill("Ada");
  await page.getByLabel("Your email address").fill("ada@example.invalid");
  await page.getByRole("button", { name: "Save and commit" }).click();

  await expect(merge(page)).toBeEnabled();
  await expect(page.getByLabel("Your name")).toHaveCount(0);
  expect((await calls(page, "syncNow"))[1]?.[1]).toEqual({
    identity: { name: "Ada", email: "ada@example.invalid" },
  });
});

test("still shows what the fetch found when a status event lands during it", async ({ page }) => {
  await installBranchBridge(page, { fetchedBehind: 2 });
  await openReview(page);

  await page.evaluate(() => window.__branch__.announce());
  // Long enough for the read the event starts to have taken the old answer.
  await page.waitForTimeout(500);
  await page.evaluate(() => window.__branch__.release());

  await expect(page.getByText("main has 2 new changes")).toBeVisible();
});

test("says why a sync stopped even though it brought new commits in", async ({ page }) => {
  await installBranchBridge(page, {
    answers: {
      mergeIntoBase: [{ ok: false, code: "branch_diverged", message: "Sync it first." }],
      syncNow: [{ pulls: true, state: "error", lastError: { code: "network_error", message: "The remote refused the push." } }],
    },
  });
  await openReview(page);
  await merge(page).click();
  await page.getByRole("button", { name: "Sync", exact: true }).click();

  await expect(page.getByRole("main").getByText("The remote refused the push.")).toBeVisible();
  await expect(page.getByRole("main").getByText("Refund an order")).toBeVisible();
  await expect(merge(page)).toBeEnabled();
});

test("keeps saying that main could not be opened after a merge", async ({ page }) => {
  await installBranchBridge(page, {
    answers: {
      mergeIntoBase: [{ ok: true, opened: false, deleted: false, notice: "Merged, but main could not be opened." }],
    },
  });
  await openReview(page);
  await merge(page).click();

  await expect(page.getByRole("button", { name: "Delete branch…" })).toBeEnabled();
  await expect(page.getByRole("main").getByText("Merged, but main could not be opened.")).toBeVisible();
});

test("drops Resolve merge once the merge is gone, and opens the next one", async ({ page }) => {
  await installBranchBridge(page, {
    behind: 2,
    answers: { pullRequestPage: [{ ok: false, code: "merging", message: "A merge is waiting." }] },
  });
  await openReview(page);
  await page.getByRole("button", { name: "Open pull request" }).click();
  await page.evaluate(() => window.__branch__.announce({ state: "merging" }));
  await page.getByRole("button", { name: "Resolve merge" }).first().click();
  // The fake's merge came from main, so abandoning it is cancelling an update.
  await page.getByRole("button", { name: "Cancel update" }).click();
  await page.getByRole("dialog").last().getByRole("button", { name: "Cancel update" }).click();

  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Resolve merge" })).toHaveCount(0);
  await page.getByRole("button", { name: "Update from main" }).click();
  await expect(page.getByRole("heading", { name: `Update ${BRANCH} from main` })).toBeVisible();
});

test("says an agent changed branch, and asks before the user takes it away", async ({ page }) => {
  await installBranchBridge(page);
  const settle = () => page.evaluate(() => window.__branch__.settle());
  await navigateDesktop(page, "/personal/personal/workflows");
  await page.getByRole("button", { name: /Desktop smoke workflow/ }).first().click();
  await page.locator('.react-flow__node[data-id="request-1"]').dblclick();
  const name = page.getByLabel("Node name");
  await expect(name).toBeVisible();
  expect(await settle()).toBe(true);
  await page.evaluate(() => window.__branch__.settleEnded());
  await name.fill("Get admins");
  expect(await settle()).toBe(false);
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await expect(name).toHaveCount(0);
  expect(await settle()).toBe(true);
  await page.evaluate(() => window.__branch__.settleEnded());

  // Typed after the answer, then another branch opens under the editor.
  await page.locator('.react-flow__node[data-id="request-1"]').dblclick();
  expect(await settle()).toBe(true);
  await name.fill("Get admins");
  await page.evaluate(() => {
    window.__branch__.agentOpens();
    // That branch holds the workflow differently.
    window.__branch__.imports();
    window.__branch__.settleEnded();
  });
  await expect(name).toHaveCount(0);
  const lost = page
    .getByRole("listitem")
    .filter({ hasText: "Your last edit to Desktop smoke workflow was not kept" });
  await expect(lost).toBeVisible();
  // It stays until closed, over the review page's buttons.
  await lost.getByRole("button", { name: "Close toast" }).click();
  await expect(lost).toHaveCount(0);
  await openReview(page);

  await page.evaluate(() => window.__branch__.agentTakes());
  await expect(page.getByText("Claude Code started a branch")).toBeVisible();
  const asked = page.getByRole("dialog");
  await merge(page).click();
  await expect(asked).toContainText(
    "Merging opens main, so its next change is refused instead of landing there.",
  );
  // The merge deletes the branch, so nothing is said about going back to it.
  await expect(asked).not.toContainText("switch back");
  await expect(asked.getByRole("button", { name: "Merge anyway" })).toBeVisible();
  await asked.getByRole("button", { name: "Stay on this branch" }).click();
  await expect(asked).toHaveCount(0);
  expect(await calls(page, "mergeIntoBase")).toEqual([]);
  const back = page.getByRole("button", { name: "Switch back to main" });
  await back.click();

  await expect(asked).toContainText("It last worked on Checkout with Apple Pay 20 seconds ago");
  const stay = asked.getByRole("button", { name: "Stay on this branch" });
  await expect(stay).toBeFocused();
  await stay.click();
  await expect(asked).toHaveCount(0);
  expect(await calls(page, "switchBranch")).toEqual([]);

  await back.click();
  await asked.getByRole("button", { name: "Switch to main" }).click();
  await expect(page.getByText("Claude Code started a branch")).toHaveCount(0);
  expect(await calls(page, "switchBranch")).toEqual([["switchBranch", "main"]]);
});

for (const applied of [true, false]) {
  const what = applied ? "keeps a changed canvas" : "names the closed editor";
  test(`${what} when the agent's branch lacks the workflow`, async ({ page }) => {
    await installBranchBridge(page);
    await navigateDesktop(page, "/personal/personal/workflows");
    await page.getByRole("button", { name: /Desktop smoke workflow/ }).first().click();
    const node = page.locator('.react-flow__node[data-id="request-1"]');
    await node.dblclick();
    expect(await page.evaluate(() => window.__branch__.settle())).toBe(true);
    await page.getByLabel("Node name").fill("Get admins");
    // Closing the editor applies it to the canvas, which is held from saving.
    if (applied) await page.getByRole("dialog").getByRole("button", { name: "Close" }).first().click();

    await page.evaluate(() => {
      window.__branch__.agentOpens();
      window.__branch__.lose();
      window.__branch__.settleEnded();
    });

    await expect(page.getByLabel("Node name")).toHaveCount(0);
    if (applied) await expect(node).toContainText("Get admins");
    else {
      await expect(page.getByText(/to Desktop smoke workflow was not kept/)).toBeVisible();
      await expect(node).toHaveCount(0);
    }
  });
}

test("shows the revision conflict for a canvas edit typed while main was imported", async ({ page }) => {
  await installBranchBridge(page);
  await navigateDesktop(page, "/personal/personal/workflows");
  await page.getByRole("button", { name: /Desktop smoke workflow/ }).first().click();
  const node = page.locator('.react-flow__node[data-id="request-1"]');
  await node.dblclick();
  expect(await page.evaluate(() => window.__branch__.settle())).toBe(true);
  await page.getByLabel("Node name").fill("Get admins");
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).first().click();

  await page.evaluate(() => {
    window.__branch__.imports();
    window.__branch__.settleEnded();
  });

  await expect(page.getByText("This workflow was changed elsewhere")).toBeVisible();
  await expect(node).toContainText("Get admins");
});

test("the review page gives way to Home without git, as in the web interface", async ({
  page,
}) => {
  await installDesktopIpc(page);
  await navigateDesktop(page, "/personal/personal/review");
  await expect(page).toHaveURL(/\/personal\/personal\/home$/);
});

test("follows the code's branch: link, offer, a new branch named after it, merged", async ({ page }) => {
  await installBranchBridge(page);
  await navigateDesktop(page, "/personal/personal/settings/version-history");

  await page.getByRole("button", { name: "Choose folder…" }).click();
  await expect(page.getByText("C:/code/shop-api")).toBeVisible();

  await page.evaluate(() => void (window.__branch__.codeBranch = "spike"));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("button", { name: "Switch to spike" })).toBeVisible();
  await page.keyboard.press("Control+Shift+B");
  await expect(page.getByRole("option", { name: /spike.*matches your code/ })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.evaluate(() => void (window.__branch__.codeBranch = "feat/apple-pay"));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByText("Your code is on feat/apple-pay")).toBeVisible();
  await expect(page.getByText("Your code is on spike")).toHaveCount(0);

  await page.getByRole("button", { name: "New branch…" }).click();
  const dialog = page.getByRole("dialog", { name: /New branch/ });
  await expect(dialog.getByLabel("Branch name")).toHaveValue("feat/apple-pay");
  await expect(dialog.getByLabel("Start from")).toHaveValue("main");
  await expect(dialog.getByText("Same name as the branch open in")).toBeVisible();
  await dialog.getByRole("button", { name: "Create branch" }).click();
  expect(await calls(page, "createBranch")).toEqual([["createBranch", "feat/apple-pay", "main"]]);

  await page.keyboard.press("Control+Shift+B");
  await expect(page.getByText("Code branch merged 12 minutes ago")).toBeVisible();
  await page.getByRole("button", { name: "Review and merge" }).click();
  await expect(page.getByText("Code: !482 merged")).toBeVisible();
});