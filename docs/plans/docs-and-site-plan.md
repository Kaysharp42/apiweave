# Docs, README and website plan

> **Started:** 2026-12-13. **Repos:** `apiweave` (public), `apiweave-cloud` (private, `apps/web`), and the capture pipeline in `video/apiweave.app` + `promo/reel`.
> **Gap report:** [`docs-and-site/01-gap-report.md`](docs-and-site/01-gap-report.md).

The handoff document for rebuilding the GitHub README, the user docs and apiweave.app around what the app does today. It covers everything from adding the first node to recording a web page and having a coding agent do the whole job, shown with real captures.

## 1. Owner decisions (2026-12-13)

| # | Decision |
|---|---|
| 1 | **Order:** audit → docs + tutorials → media → README → website. Each phase is usable when it lands. |
| 2 | **Docs source of truth:** `apiweave/docs/`. The website renders it. Nothing is written twice. |
| 3 | **Docs version on the site:** the latest release tag, which is the same tag the Download button resolves. |
| 4 | **Docs engine:** `fumadocs-core` (page tree, static search index, TOC, prev/next) + `fumadocs-mdx` (content source), rendered by **our own** components in the new look. No Fumadocs UI. |
| 5 | **Docs layout:** carbonmod.gg-style. It has a left sidebar of grouped sections, an "On this page" outline, search, prev/next and "Edit on GitHub". |
| 6 | **Website look:** the full redesign that the UI rework plan already specifies (W1–W3 in [`ui-rework-plan.md`](ui-rework-plan.md)), so the site matches the reworked app. **Dark + light** toggle. |
| 7 | **Media:** re-record everything in the new UI with the existing pipeline (ShopFlow + Playwright `_electron`). That includes the 64 s trailer and the 2:22 narrated tour. |
| 8 | **Media hosting:** `apiweave.app/media/…` (Cloudflare Pages, in the private repo). The README and docs use absolute `https://apiweave.app/media/…` URLs. The site rewrites them to relative paths. Binaries never enter the public repo. |
| 9 | **README:** a visual feature tour. One section per feature, each with a short looping GIF/animated WebP, 3–5 "how to" steps and a link to the full doc. |
| 10 | **Delivery:** stacked PRs, **one per feature**. I open them; the owner merges. Nothing deploys before a merge. |
| 11 | **Who writes what:** code goes to `opencode-go/deepseek-v4.1-flash` subagents and CSS/UI to `claude-agent/sonnet` subagents. Every result is reviewed (diff read, gates run) before it is committed. |

## 2. Stacked PRs

No stacking tool is installed, so stacks use plain git + `gh`:

```bash
git switch -c <child> <parent>                     # branch off the PR below
gh pr create --base <parent> --head <child> …      # the PR diff shows only this feature
# after <parent> is squash-merged into main:
git rebase --onto origin/main <parent> <child> && git push --force-with-lease
gh pr edit <child> --base main
```

Each stack merges bottom-up. A PR's description names the PR below it.

### `apiweave` stacks

| Stack | PRs (bottom → top) |
|---|---|
| **D: docs + tutorials** | `docs/plan` (this file + gap report) → `docs/media-conventions` (template allows media) → one PR per feature area (see the gap report §5) |
| **M: media embeds** | one PR per feature area, adding the `apiweave.app/media` embeds to its doc pages. Merged only after the matching media is deployed on the site |
| **R: README** | `docs/readme-tour`, after stack M |

### `apiweave-cloud` stacks

Off a fresh branch from `origin/main` (the old checkout is on `feat/web-post-1.0` with untracked files; don't build on it).

| PR | Content |
|---|---|
| W1 | Doctrine + tokens: rewrite `apps/web/DESIGN.md`, `globals.css` tokens, DM Sans + JetBrains Mono, guard scripts |
| W2a | Chrome: sticky nav with a real mobile menu, 4-column footer, theme toggle |
| W2b | Home on the new section rhythm |
| D1 | Docs engine: release-tag sync of `apiweave/docs`, `fumadocs-mdx` source, link and media rewriting |
| D2 | Docs shell: sidebar, "On this page", search, prev/next, Edit on GitHub, mobile drawer |
| D3 | Docs content components: callouts, code blocks, `<Media>` (video/GIF with poster), tables |
| W3 | `/download`, `/tour`, guides, `/compare/postman-flows` in the new look |
| V1…Vn | Media per feature area (mp4 + poster + README GIF/WebP) |
| V-tour | Re-rendered trailer + narrated tour, text tracks, chapter thumbs |

## 3. Docs pipeline (website)

1. **Sync.** A build step resolves the latest release tag (`lib/release.ts` already does this for downloads). It downloads that tag's tarball from GitHub and extracts `docs/` into a git-ignored content folder. `docs/plans/**` and `docs/.scratch/**` are excluded.
2. **Rewrite.** Relative `.md` links become site routes (`../features/x.md#a` → `/docs/features/x#a`). Links outside `docs/` (`../CHANGELOG.md`, source files) become GitHub URLs at the same tag. `https://apiweave.app/media/…` becomes `/media/…`.
3. **Render.** `fumadocs-mdx` builds the page tree. The sidebar groups follow the order in `docs/**/meta.json`, which ships with the docs so the app repo controls navigation. Search is a static index built at export time.
4. **Edit on GitHub** links to `apiweave/docs/<path>` on `main`.

## 4. Media pipeline

- **Capture:** `video/apiweave.app/generator`, on a capture worktree of `apiweave` `main` running the reworked UI, dark theme. Light stills are taken only where the site shows them in light mode.
- **Per shot, three outputs:**
  - `video/<id>.mp4` (H.264, `+faststart`), used by the site and docs
  - `posters/<id>.webp`
  - `readme/<id>.webp` (animated, ≤ ~3 MB, 3–8 s loop), used in the README and docs
- **Catalogue:** `apps/web/public/media/README.md` lists every asset, its source take and every substitution. That rule exists today and stays.
- **Content rule:** ShopFlow demo data only. No real endpoint, account or secret value.
- **Local pipeline:** keep `video/`, `promo/` and `shopflow-demo/` untracked. Before editing any capture script, save a `.orig` copy beside it. Preserve existing backups.
- **Capture checkout:** `apiweave-capture` follows `main`. The isolated `apiweave-capture-preview` combines #256, #245 and #251 for early takes. Before publishing, verify against the merged UI and retake any changed screens, including old branding.
- **Cookie demo:** ShopFlow login returns a bearer token. Use a disclosed local ShopFlow fixture that sets a currency cookie and reports the selected currency on the next request. Verify EUR with the jar on and the USD default with it off. Catalogue the fixture with the take.

## 5. Status

| Phase | State |
|---|---|
| 1 Audit | ✅ [gap report](docs-and-site/01-gap-report.md). Its §5 is the D-stack PR list |
| 2 Docs + tutorials | In review through D14; 46 lessons across nine chapters |
| 3 Media | 32 stills and 35/35 loops captured. Live agent recording captured; trailer and narrated tour pending |
| 4 README | Draft with 34 walkthroughs and 70 media placements; awaiting published assets |
| 5 Website (W1–W3 + D1–D3) | In review through D3, download, tour and guides; comparison in progress |
| 6 Product gaps (§6) | All gaps merged (G1–G18, G20–G25; G19 is a capture issue). G13: client certificates only; browser CA trust is a known limitation. Docs and CHANGELOG updated in the gap follow-ups PR. |

## 6. Product gaps found while writing the docs

Writing every page against the code turned up places where the app is missing a control, says something untrue, or carries code that never runs. The docs describe the app **as it behaves today**, so each fix below also updates the page and lesson that currently document the gap, in the same PR.

**How these PRs are made:**
- One `fix/…` or `feat/…` PR per row, separate from stack D.
- A fix that starts before stack D has merged branches from the top of stack D, so it can update the pages that describe the gap. Otherwise it branches from `main`.
- Every row needs a unit test for the new behaviour, and `npm test`, typecheck, lint and `build:app` must pass.

| # | Gap | Evidence | Fix | Docs to update | State |
|---|---|---|---|---|---|
| G1 | The project page can't be reached. Nothing navigates to `/:org/:ws/projects/:id`, so **Run project**, project run cards, reports and run history are unreachable in the UI. `WorkspaceEmptyState`'s `onOpenCollection` has no caller. | `App.tsx` route; no `navigate` to it anywhere in `app/src` | **Open project** as the first item of the project row menu and in the row's hover strip. Wire or delete `onOpenCollection`. | `projects.md`, `runs.md` (Agent and project runs), `app-tour.md` (row menus), lesson `projects` | ✅ merged #251 |
| G2 | The delete-project confirmation says attached workflows "will be unassigned", but the service refuses to delete a project that still has workflows. | `collection_service.ts` ("Cannot delete collection…") | Make the confirmation and the refusal say the project has to be empty first. | `projects.md` | ✅ merged #251 |
| G3 | **Add more workflows** (Manage workflows) saves a workflow into `workflowOrder` but never makes it a member, so it isn't in the project. | `CollectionManager.tsx` saves `workflowOrder` only | Picking an existing workflow assigns it to the project, the same as **Assign**, before saving the order. | `projects.md`, lesson `projects` | ✅ merged #265 |
| G4 | No UI chooses the workspace's **Default** environment. It is set only by `isDefault` in the workspace repository, so a workspace without git can never change it. | `isDefault` is written only in `workspace_repo_import.ts` | A **Set as default** row action on Settings › Environments, persisted through `environment_service` and written to the repository on sync. | `environments-and-secrets.md` (The Default Environment), lesson `environments` | ✅ merged #267 |
| G5 | An environment-scoped secret can't be created directly. The editor's **Manage** panel only sets or removes values on names that already exist, so new names come only through **Import variables…** with **Secret** on. | `SecretsPanel.tsx` (empty state: "Import variables … to add some") | An **Add secret** action in the **Manage** panel that opens the secret form scoped to that environment. | `environments-and-secrets.md` (Secret Scopes), lesson `secrets` | ✅ merged #269 |
| G6 | The **Allowed workspaces** card in the environment form never renders, because both callers pass `showAllowedWorkspaces={false}`. | `WorkspaceEnvironmentsPage.tsx`, `EnvironmentForm.tsx` | **Owner decision: remove.** Delete the card, the prop and whatever backs them. | none | ✅ merged #262 |
| G7 | After a secret is moved, the Secrets page warns that a request "will go out with the placeholder unresolved". In fact the run is refused with **Missing environment variables and secrets**. | `WorkspaceSecretsPage.tsx` vs `run_input_check.ts` | Change the warning to say runs that use the secret will be refused until it exists in their scope. | none, the docs already describe the refusal | ✅ merged #259 |
| G8 | Postman import always creates a new project; it can't import into an existing one. `projects.importPostman` never takes a target project. | `PostmanImportPanel.tsx`, `core/ipc/handlers/projects.ts` | A **Create new project** / **Import to existing project** choice, like the `.aweproject` import. | `import.md`, `migrating-from-postman.md`, lesson `postman-import` | ✅ merged #275 |
| G9 | The "Swagger refresh partial: …" summary never fires, because the refresh result carries no `stats`. Two toasts in `useSwaggerRefresh.ts` (no environment selected / no Swagger URL) can't be reached, because the toolbar button is hidden in both cases. | `useSwaggerRefresh.ts`, `swaggerRefreshSummary.ts` | Return `stats` from the refresh so a partial failure is reported, and delete the two unreachable toasts. | `import.md` (Environment-linked OpenAPI) | ✅ merged #266 |
| G10 | The CLI refuses missing **secrets** (exit 2) but doesn't pre-check **environment** values. An unset `{{env.X}}` reaches the executor and is sent literally, while the app refuses the same run. | `cli.ts` `checkBeforeRun` | Run the same `run_input_check` the app uses and exit 2 listing missing env values and secrets. | `environments-and-secrets.md` (Before a run), `ci.md`, `placeholders.md` | ✅ merged #261 |
| G11 | There's no way to duplicate a whole workflow. Copy and paste of nodes, export and re-import is the only route. | no duplicate action in `rowContextMenus.ts` or the command registry | **Duplicate…** on the workflow row menu, creating `<name> (copy)` in the same project. | `app-tour.md` (row menus), `canvas.md` | ✅ merged #272 |
| G12 | gRPC calls and gRPC discovery ignore the proxy in Settings › Network. They use the custom CAs and client certificates, but a network that only allows traffic through a proxy can't reach a gRPC server. | `core/runner/grpc.ts` has no proxy path | Tunnel gRPC through the configured proxy with HTTP CONNECT, and apply the same bypass list. `@grpc/grpc-js` already has CONNECT-proxy support, driven by `grpc_proxy`/`https_proxy`. Check how to set it per channel before choosing the mechanism. | `network.md` (applicability table), `nodes/grpc.md` | ✅ merged #273 |
| G13 | Browser steps use the proxy but not the custom CAs or client certificates, so a page behind an internal CA or mTLS fails where the same host's HTTP nodes pass. | `cli.ts` `cliBrowserLaunch` ("Trusted CAs and client certificates do not reach the browser"); the app's browser launch likewise | Pass client certificates through Playwright's `clientCertificates` context option, and trust the custom CAs in the launched browser. **Client certificates: PR #276.** **CA trust: known limitation.** Playwright 1.64.1 has no CA option, and `--ignore-certificate-errors-spki-list` was verified to have no effect. A page behind a private CA still needs `--insecure` or the CA in the OS store. Revisit when Playwright adds CA trust. | `network.md`, `browser-steps.md`, `known-limitations.md` | ✅ merged #276 (client certificates; CA trust is a known limitation) |
| G14 | The CLI's `--insecure` turns off TLS verification for HTTP, SSE and browser steps, but not for WebSocket or gRPC. | `cli.ts` `networkConfig`, `CliHttp`, `cliBrowserLaunch` | Apply `--insecure` to WebSocket and gRPC too, so the flag means the same thing everywhere. | `network.md` (CLI), `ci.md` | ✅ merged #260 |
| G15 | The HTTP node's path-variable hint reads "(Use :varName in URL)", but the runner (and the Postman importer) substitute `{name}`, so following the hint leaves the URL unchanged. | `HTTPRequestNode.tsx` hint vs `executor.ts` path substitution | Change the hint to `(Use {name} in URL)`, and the `http-requests` lesson that quotes it. | `nodes/http.md` (already documents `{name}`), lesson `http-requests` | ✅ merged #258 |
| G16 | Merge's **Wait for any** and **First completes** run the same code: continue when at least one branch has a result. Their editor tips promise different things ("fastest-success fallback" vs "response speed"). | `executor.ts` `executeMerge` (`mergeStrategy === "any" \|\| mergeStrategy === "first"`), `MergeConfigPanel.tsx` tips | **Owner decision: consolidate.** Keep one strategy under one name, and delete the other with its tip. No compatibility path, per AGENTS.md. | `nodes/control-flow.md` (Merge), lesson `delay-merge` | ✅ merged #263 |
| G17 | HTTP results show cookies received, but users cannot see which cookies the run sent after combining jar and node entries. | `ResponseInspector.tsx` reads `response.cookies`; the request editor shows configured rows only. | Show sent cookie names and source (jar or node) per request attempt, without recording values or raw headers. Test URL matching, overrides and jar-off behaviour. | `nodes/http.md` (The Cookie Jar), lesson `http-requests` | ✅ merged #277 |
| G18 | Quick-add highlights SSE for `assert` because a description match precedes the Assertion name. Pressing Enter adds the wrong node for that search. | `CanvasNodeContextMenu.tsx` resets `activeIndex` to zero on every query; verified in the quick-add recording. | Prefer an exact name or name prefix over description-only matches for the initial selection. Keep the matches and arrow navigation, and test `assert` followed by Enter. | `canvas.md` (The Quick-Add Menu), README canvas walkthrough | ✅ merged #268 |
| G20 | The README, MCP integration page and the `agent-e2e` lesson give `/apiweave:e2e` as the one command, including for Claude Code. The Claude Code CLI v2.1.346 rejects it: its prompts run as `/mcp__<server>__<prompt>`, and `/apiweave:e2e` is only the slash-menu label. The same single spelling is used for `author_assertions`. | `video/apiweave.app/generator/out/tour-live/MANIFEST.md` (M1 live take: take 4 answered `Unknown command: /apiweave:e2e`; take 5 succeeded with `/mcp__apiweave__e2e`); Claude Code MCP docs ("Use MCP prompts as commands") and OpenCode MCP docs ("Names"). | Give each verified client its own command: OpenCode `/apiweave:e2e`, Claude Code `/mcp__apiweave__e2e`; do the same for `author_assertions`; call the Claude Code slash-menu label a label, not a command; keep the task quoted and keep plain-words guidance where prompts are absent. Do not claim every client or version shares one spelling. | `README.md`, `features/mcp-integration.md`, `features/tutorials.md`, lesson `agent-e2e` | ✅ merged #257 |
| G21 | On a fast run (tens of milliseconds), the run camera pulls back to frame the whole graph and stays there. With a seeded workflow laid out as one row (11 nodes ≈ 4,200 px), no node label is readable while it runs. | Homepage capture batch (`out/preview-reworks/homepage/MANIFEST.md`, takes `demo-preview-1..4` and `failure-clip-1..4`): the follow camera zoomed out on every take, so the final takes pan by hand and show **Resume follow**. `useRunCamera.ts` keeps finished nodes in the aim while they fade, so a run that completes inside the attention window frames every node at once. | Cap how far the camera zooms out to follow a run, so labels stay readable, and pan along the active front instead of framing all recently finished nodes. Test it with an 11-node run that finishes in under 100 ms. | `features/canvas.md` (run camera), lessons in `firstSteps` and `debugAndObserve` | ✅ merged #264 |
| G22 | A failed comparison rule says only **Value does not match**, although the evaluation records the expected and actual JSON types. A type rule that got a string instead of an integer does not say so. | `AssertionNode.tsx` `assertionFailureMessage` falls back to "Value does not match"; `AssertionEvaluationSchema` carries `expectedType` and `actualType`. Seen in the homepage failure take (`price: "89.00"` against `type integer`). | When the types differ, say so: "Expected integer, found string". Show types only, never values, so a response body or token still cannot reach the canvas. | `features/nodes/assertion.md` (reading a failed rule) | ✅ merged #270 |
| G23 | In **Manage workflows**, **Remove** drops the workflow from the saved order but leaves it a member, and the project run adds back every member missing from the order. A removed workflow still runs. | `project_runner.ts` `planProjectRun` appends members not in `workflowOrder`; `CollectionManager.tsx` Remove edits the order only. Found while fixing G3. | Make **Remove** unassign the workflow from the project (the same write as the project page's unassign), so the dialog's list, the members and the run agree. Test that a removed workflow is neither a member nor run. | `projects.md` (Remove), lesson `projects` | ✅ merged #274 |
| G25 | **Cause found; fix in PR #278.** After a browser workflow's last node finishes, the run can stay **Running…** for anywhere from 0.5 s to 27 s before it is recorded complete. Every node runs back to back; all the variance is in that tail. | Run-camera QA (`out/qa-run-camera/MANIFEST.md`, `analysis/storefront-timing.json`): eight `Storefront checkout` takes across three builds, with the same tail on `main` and the fix branch. The CPU was near 100% from other work. The runner writes nothing during the tail. Unconfirmed guess: browser shutdown slowed by CPU starvation. | Add timing around the end of a browser run (context and browser close, evidence flush) to find the step. If teardown is the cause, record the run complete before closing the browser. **Measured:** `browser.close()` waits for Chrome's process exit and temporary-profile deletion: ~130 ms idle, 21–25 s under full CPU load. Video, evidence flush, child runs and the DB write were ruled out. PR #278 records the run first and closes the browser afterwards (tail under load: 5 ms). | `browser-steps.md`, `architecture.md` | ✅ merged #278 |
| G24 | Refreshing from a Swagger URL lists the imported Start and End nodes in the palette group as requests (labelled Start and End, method GET). | `useSwaggerRefresh.ts` maps every node of `result.nodes` to an `ImportedItem`, not only `http-request` nodes. Found while fixing G9. | Build the palette items from `http-request` nodes only, with a test. | none | ✅ merged #271 |

Order: G1–G2 (in progress), then G7, G10, G14 and G15 (wrong or inconsistent behaviour), then G21, G3, G4, G5, G9, G12, G13, G8, G11, G17, G18, G22, G23 and G24. G6 (remove) and G16 (consolidate) were decided by the owner and follow G15. G20 is being fixed in the docs pass.

## 7. Capture issues

**G19 — Checkout confirmation during recording (resolved).** The second Playwright client that measures mask positions dismissed the confirmation before the workflow could answer it. In isolated cross-process tests it prevented 36 of 60 accepts. With the observer listening without answering, the workflow's choice held for 30 accepts and 30 dismissals. After removing the delay workaround, the unmodified workflow confirmed order `SF-10001`, reached **Delivered** and passed its API checks. The fix was confined to the recording harness.
