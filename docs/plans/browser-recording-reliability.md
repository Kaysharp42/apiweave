# Browser recording reliability: legacy and modern sites

**Status:** Proposed · revised 20 December 2026 · Baseline `c92fe537` · Follow-up to the [browser steps plan](browser-steps-plan.md)

**First delivery (M0):** stop the two leaks this research reproduced — a password typed into a reused field is stored as text, and a chosen upload's file name is stored in a broken step. Ship M0 on its own, before Firefox or any new capability.

The goal is to record a real task once, replay it in a fresh browser, and reach the same result. A user who clicks **Edit** on order A02 should still edit A02 after the table is sorted. If the recorder cannot establish which order the user meant, replay stops before clicking.

## What "bulletproof" means here

No recorder captures every site automatically, and this plan does not promise that. It promises four things, on every supported engine:

1. **No leaks.** A secret, a typed password or a private file name never reaches a workflow, a result, a log, a report or an export.
2. **No false passes.** A run never reports success when the page did not do what the recording did.
3. **No guessed actions.** When the target, the page or the outcome is uncertain, replay stops before acting and says why.
4. **No silent gaps.** Every user action becomes a step, an intentional merge, or a visible **Needs review** step that blocks the run until repaired.

Each interaction is published as **automatic**, **guided** (the user confirms or picks), **manual checkpoint** (a human must act, e.g. CAPTCHA) or **unsupported**, per engine. Support is never claimed from a site's age or framework.

## Decisions

- Target sites that work in current Chromium (installed Chrome, Edge, Playwright Chromium) and **Playwright Firefox**, including HTML from the 2000s and 2010s. Exclude Internet Explorer and IE mode, ActiveX, Flash, Java applets, stock Firefox and WebKit.
- A site that depends on APIs modern browsers removed — `window.showModalDialog` (removed in Chrome 43 and Firefox 56), plug-ins, `document.all`-only scripts that never ran outside IE — fails for a person in the same browser, and is listed as unsupported rather than worked around.
- Keep recording automatic. When an action cannot be captured faithfully, record a **Needs review** step at that position and offer guided repair. Never switch target, force a click or retry a possibly completed submission to make a run pass.
- Keep one editable node per action or check, one ordered browser chain, a fresh profile per run, and one runner for desktop and CLI. Several pages share a context and run in sequence.
- Recording, file selection, credentials and repair stay privileged desktop actions. An agent, an imported workflow or a web page cannot grant itself files, credentials or browser settings.

## Evidence

The recorder uses `playwright-core` **1.64.1** and its private `_startRecording`. The targeted baseline passed **363 tests in 25 files**; the full suite passed **7,361 tests** (3 skipped). Every probe below ran headless on Linux against synthetic loopback pages, with no real accounts. They are observations, not coverage claims.

### End-to-end probes (record with `BrowserRecording`, replay with `runBrowserStep`)

| Case | Chromium 156 | Firefox 157 | Regression to keep |
| --- | --- | --- | --- |
| Text field replaced by a password field under the same `data-testid` | **Password emitted as literal text** | Same | No partial or whole marker reaches the listener. |
| Native file chooser, then pick a file | **`fill` step holding `C:\fakepath\<file name>`**, no warning; replay fails | Same | No file name in any step; a blocking gap instead. |
| No-doctype table, three identical **Edit** buttons, rows reordered | Correct row (row-scoped locator) | Correct | Remove and duplicate A02: no other row is touched. |
| `<frameset>` with named panes and inline `onclick` | Correct | Correct | Nested, navigated and cross-origin panes. |
| Open shadow root button | Correct | Correct | Host replaced between steps. |
| `onkeyup` handler copies the text | Replay **passes**, handler never runs | Same | Assert the handler's output, not only the value. |
| Canvas, click at (20, 50), left zone ends at x=80 | Replay clicks the centre and **passes** | Same | Assert the zone. |
| `<input type="image">`, click at (20, 50) | Form sends `x=150` on replay | Same | Assert the submitted coordinates. |
| Image map `<area>` | Recorded as an `alt` locator; replay **times out** | Same | Click the mapped region, or stop at record time. |
| CSS hover menu | Child click only; replay times out | Same | Menu opens before the click. |
| Popup login that updates its opener | Popup actions dropped with a warning; replay rejects the window | Same | Authenticated state back on the opener. |
| `download` link | Click recorded, no download check | Same | A cancelled download fails. |
| Escape pressed on the page | `press` step whose locator is **the whole body text** | Same | Page-level key press without a locator. |
| Range slider, date input, right-click with the page's own menu | Correct | Correct | Keep. |
| HTTP Basic intranet page | 401; APIWeave has no way to supply credentials | Same | Credentials per origin from a secret. |

**Firefox replay.** With only the launch engine switched, every Firefox replay failed on its first step: `step.ts` asks Chromium's CDP for extra tabs after each action, and Firefox rejects `newCDPSession`. A failure is then reported *after* the action already ran. Replacing that check with an immediate `context.pages()` count made most cases pass but let the popup login **pass while signed out** — the popup had not appeared yet. Tab tracking must see a window before it responds and be armed before the action; M3 reads Playwright's server-side window list and closes through it.

### Root causes, by layer

The pinned Playwright recorder is a black box APIWeave cannot change. Each gap is fixed in the layer APIWeave owns.

| Layer | Cause (verified) | Consequence | Fixed in |
| --- | --- | --- | --- |
| Playwright recorder | Computes a click `position` only when the target is a `<canvas>` | Image buttons, image maps, SVG and sliders replay at the centre | M1, M9 |
| Playwright recorder | Emits no `press` for single characters, Backspace or Delete: typing becomes one `fill` | Key-driven fields (`onkeyup`, masks, live search) replay without their events | M7 |
| Playwright recorder | Never emits `hover` in this recording mode | Hover menus lose their opening step; the feature guide claimed otherwise (fixed in this revision) | M9 |
| Playwright recorder | A picked file arrives as `fill` with `C:\fakepath\<name>`, not `setInputFiles` | File name stored; the converter's upload warning never fires | M0 |
| Converter (`recording.ts`, `recorded.ts`) | Password status cached per selector for the whole recording | A field replaced under the same selector keeps the first answer | M0 |
| Converter | `readRecorderAction` drops `position`; a page-level key press keeps a body-text locator; several cases skip with no warning; queue errors are swallowed | Wrong replays and invisible gaps | M1, M2 |
| Runner (`step.ts`, `session.ts`) | CDP-only tab check (replaced by the server window list in M3); `fill` only; centre clicks; no `httpCredentials`, `locale` or `timezoneId` | Firefox cannot run; legacy auth and locale-dependent text fail | M1, M3–M5 |
| Tests | `recorded.test.ts` feeds a hand-written `setInputFiles` payload that the real recorder never sends | A passing test hid the upload leak | M0 |

### Where the code lives

| Area | Starting points under `app/` |
| --- | --- |
| Capture | [recording.ts](../../app/core/runner/browser/recording.ts), [recorded.ts](../../app/core/runner/browser/recorded.ts), [recording_values.ts](../../app/core/runner/browser/recording_values.ts) |
| Targets and outcomes | [selector_parse.ts](../../app/core/runner/browser/selector_parse.ts), [target_identity.ts](../../app/core/runner/browser/target_identity.ts), [record_match.ts](../../app/core/runner/browser/record_match.ts), [locator.ts](../../app/core/runner/browser/locator.ts), [outcome_check.ts](../../app/core/runner/browser/outcome_check.ts) |
| Replay | [session.ts](../../app/core/runner/browser/session.ts), [step.ts](../../app/core/runner/browser/step.ts), [capture.ts](../../app/core/runner/browser/capture.ts) |
| Schema | [BrowserNodeDataSchema.ts](../../app/shared/zod-schemas/BrowserNodeDataSchema.ts), [BrowserChannelSchema.ts](../../app/shared/zod-schemas/BrowserChannelSchema.ts) |
| Repair and canvas | [browser_recording_service.ts](../../app/core/services/browser_recording_service.ts), [browser_replay.ts](../../app/core/services/browser_replay.ts), [useBrowserRecording.ts](../../app/src/hooks/useBrowserRecording.ts) |

## Agent assignments

**Claude Opus 5.6 (main session)** orchestrates all milestones and release gates. Opus assigns files, sequences dependencies, passes the design session's briefs to DeepSeek Flash subagents, verifies results, integrates approved changes, commits and reports progress. Only independent tasks with separate file ownership may run in parallel.

These assignments apply prospectively from the final M2.4 review onward; GPT-6.3 Astra designed and reviewed the M2.4 corrections before it. They do not change the attribution of earlier completed work.

Repeat this cycle for **each numbered task** below, including any smaller steps the design session identifies:

1. **Design — a separate Claude Opus 5.6 design subagent (`claude-agent/opus`).** Give the main session an implementation brief with the files, expected behavior, interface changes, named tests, negative controls and verification commands. For bugs, specify how to reproduce the failure first.
2. **Implement — DeepSeek Flash (`opencode-go/deepseek-v4.1-flash`).** Write the tests, code and documentation in the brief. Return the diff and test results, including evidence of the original failure. Send unresolved design questions through the main session to the design subagent.
3. **Review — a fresh, independent, read-only Claude Opus 5.6 review subagent (`claude-agent/opus`).** Check the diff and evidence against the brief and the four guarantees. Return **approved** or **changes required** with specific findings. The main session routes fixes to Flash, reruns affected checks and requests another independent Claude Opus 5.6 review. Dependent work waits for approval. Missing evidence or an unavailable model blocks the task.

| Scope | Tasks | Design | Implementation | Review per task |
| --- | --- | --- | --- | --- |
| M0 | 1. Real recorder reproductions; 2. Passwords; 3. File inputs; 4. Existing workflows | Claude Opus 5.6 | DeepSeek Flash | Claude Opus 5.6 |
| M1 | 1. Canvas position; 2. Page-level keys. Hover docs already corrected in `e98e7b01`. | Claude Opus 5.6 | DeepSeek Flash | Claude Opus 5.6 |
| M2 | 1. Fixture harness; 2. Needs review and repair; 3. Recorder adapter; 4. Stop and crash | Claude Opus 5.6 | DeepSeek Flash | Claude Opus 5.6 |
| M3 | 1. Page tracking; 2. Unexpected windows (M3.3 slow-window tests and CDP removal folded in) | Claude Opus 5.6 | DeepSeek Flash | Claude Opus 5.6 |
| M4 | 1. Firefox selection and launch; 2. Installation; 3. Cross-engine verification; 4. CI | Claude Opus 5.6 | DeepSeek Flash | Claude Opus 5.6 |
| M5 | 1. HTTP authentication; 2. Locale and time zone; 3. Certificates and encodings; 4. Permissions | Claude Opus 5.6 | DeepSeek Flash | Claude Opus 5.6 |
| M6 | 1. Stable locators; 2. Target confirmation; 3. Frames; 4. Target and origin checks | Claude Opus 5.6 | DeepSeek Flash | Claude Opus 5.6 |
| M7 | 1. Key-driven fields; 2. Postbacks; 3. Outcome checks; 4. Combined legacy test | Claude Opus 5.6 | DeepSeek Flash | Claude Opus 5.6 |
| M8 | 1. Page identity and scope; 2. Login and host approvals; 3. Dialogs | Claude Opus 5.6 | DeepSeek Flash | Claude Opus 5.6 |
| M9 | 1. Upload; 2. Download; 3. Hover; 4. Image controls, SVG, sliders and M7 coordinates; 5. Drag and scroll | Claude Opus 5.6 | DeepSeek Flash | Claude Opus 5.6 |
| Release gates | 1. Change checks; 2. Release checks; 3. Reliability runs; 4. Authorized sites; 5. Documentation | Claude Opus 5.6 | DeepSeek Flash | Claude Opus 5.6 |

Every Claude Opus 5.6 design and review assignment in the table uses a separate subagent verified as the exact model `claude-agent/opus`.

M0 used targeted probes and a separate review of its failing reproductions before the fixes. The main session verified the fixes before committing. Use the shared harness from M2 onward. Apply the observer safety requirements to every M9 task that uses page messages.

### Session compaction

Opus checks the main session's context usage at handoffs and requests compaction at the recurring **250,000-token ceiling** each time the context grows to that size. Honor an earlier automatic trigger: the current main session measured **231,200 tokens**, though that can vary. Opus maintains the checkpoint from the first handoff, refreshes it before long operations and at each handoff, and checks usage more frequently from **200,000 tokens** so mid-task compaction is safe. Track the current task, approved steps, outstanding findings, active agents and file ownership, changed files, commits, test results, blockers and next action in the checkpoint. Omit secrets and raw recorder data. After compaction, reconcile the checkpoint with this plan and the working tree before dispatching more work.

## Milestones

Each milestone ships on its own, leaves the product working, and adds a capability only when recording, editing, validation, replay, diagnostics, export and the CLI all handle it. Sizes are rough: **S** a few days, **M** about a week, **L** several weeks.

### M0 — Stop the leaks (S)

1. **Tests from real payloads.** Reproduce both cases with the real recorder in `recording.test.ts`: the two-stage form (replacement under the same test ID, same-node type change, navigation, fast submit) and a file chosen through Playwright's `filechooser`. Assert that no synthetic marker or file name reaches the listener, even before Stop. Replace the hand-written `setInputFiles` unit case with the payload the recorder really sends.
2. **Password per event.** Remove the per-selector cache in `isPasswordField`. Classify each `fill` event against the element it actually targets, at receipt, and treat a field as sensitive if it *ever* was `type="password"` during the edit (a show-password toggle keeps it sensitive). When the page cannot answer, keep today's rule: count it as a password.
3. **File inputs.** Before converting a `fill`, ask the page whether its target is `<input type="file">` (the same at-receipt question as the password check). If so — or if the text starts with `C:\fakepath\` — drop the value and emit the upload warning. M2 adds a blocking **Needs review** step until M9 supports uploads.
4. **Existing workflows.** Literal passwords already recorded cannot be found after the fact; say so in the release notes, naming the two-stage-form pattern. A `fill` value starting with `C:\fakepath\` is flagged by the workflow analyzer so users can find and delete it.

**Exit:** both reproductions fail before the fix and pass after it, in Chromium and Firefox. A grep for the markers across auto-save, run results, logs, CLI reports and exports finds nothing.

### M1 — Replay fidelity quick wins (S)

- **Canvas position.** Read `position` in `readRecorderAction` for `click`; add an optional element-relative `position` to the `click` schema; pass it to `locator.click`. Refuse at run time when the element's size differs from the recorded size by more than a small tolerance, rather than scaling silently (recorded size goes in the step).
- **Page-level key presses.** A `press` whose selector targets `body`/`html`, or whose text locator is the page's entire text, becomes a locator-less `press` (`page.keyboard`).
- **Docs.** The feature guide no longer claims hover is recorded (done in this revision).

**Exit:** the canvas and Escape probes pass full Chromium replay and isolated Firefox action tests. Repeat both through the full Firefox runner in M3 before enabling Firefox in M4.

### M2 — Visible gaps and a proving harness (M)

- **Fixture harness.** Turn the probes into permanent fixtures: a loopback server that counts writes and records which row changed, a recorder driven through realistic input, the steps serialized through the real schema, reopened, replayed in a clean browser, and judged by server state, not by "no error". Each fixture has a negative control in which the app ignores the action and the test must fail. Every later milestone adds its cases here.
- **Needs review step.** Add `action: "needs-review"` to `BrowserNodeDataSchema`, with a reason code (`upload`, `image-map`, `popup`, `hover-menu`, `unsupported-check`, `processing-error`, …) and the locator when known. It is an ordinary node, so auto-save, undo, export, Git and MCP reads carry it with no extra plumbing. The first users are the M0 upload gap, a click on an image map `<area>` (which otherwise times out on replay), popup actions and the toolbar checks with no step. The analyzer refuses to run a workflow that contains one, in desktop and CLI. Its menu offers **Re-pick element**, **Re-record from here**, **Replace with step** and **Delete**. Toasts stay, but they are no longer the only record of a gap.
- **Recorder adapter.** One module validates every raw action and signal. It distinguishes known noise, merged input, accepted steps, unsupported actions and handler failures. A failure inside the queue becomes a **Needs review** step instead of disappearing.
- **Stop and crash.** Test Stop right after typing, page close, browser crash and renderer reload mid-recording. Pending updates drain in order within a deadline; if delivery cannot be proved, the recording ends with a **Needs review** step saying so.

**Example repair:** after Stop the toolbar reads "12 steps recorded · 1 needs review". Selecting it frames the step between **Open menu** and **Choose report**. Re-pick highlights the target without clicking it and applies one undoable edit through `WorkflowContext`. If repair replays earlier steps, the dialog lists them first, because they run for real.

**Exit:** every expected fixture interaction has a step, a merge or a **Needs review** step; gaps survive reopen and export; a fixture that ignores its submission fails.

### M3 — Engine-neutral page tracking (M)

- Page tracking (M3.1) and unexpected windows (M3.2) ship as one PR; M3.3 (slow-window tests and CDP removal) is folded into M3.2.
- Move tab tracking from `step.ts` into `BrowserSession`. Playwright's public events hold a window back until its first response, so `PageTracker` reads Playwright's internal server-side window list and its `page` event, which know every window from the moment the browser creates it on both engines. It closes a window through the server half (`closePage(false)`), asks again when the browser ignores the first close, waits for a closed popup's own popup, and fails while one stays open so later steps do not act. The list misses a window that opens and closes between two looks, so the server `page` event stays. Check before a step acts, after its action and after the page's evidence. Internal access is covered by a pinned-version real-browser test.
- Service workers stay allowed in both engines: the server list sees windows behind them, so M3.1's `javascript:`, service-worker and named-window limits no longer apply. With the list, CDP is deleted with no known gap.
- Until M8, a step that opens a page still fails clearly, closes it and keeps the original page — now on both engines.
- Cases: response delayed past the action, `about:blank` then redirect, a popup that closes itself, two windows at once, a `javascript:` window, a window that stays open, a window opened while the last step's page settles, cancel while closing, and the existing slow-window test in [executor_browser.test.ts](../../app/core/runner/__tests__/executor_browser.test.ts#L863).

**Exit:** a delayed unexpected window cannot let a step pass or redirect the next step, in either engine. Both M1 probes pass full Firefox replay.

### M4 — Playwright Firefox (M)

- Add `firefox` to `BrowserChannelSchema`, detection, launch (`firefox.launch()`), Settings › Browser, the CLI's `--browser`, `findTestBrowser` and the packaged smoke test. An explicitly chosen engine is never silently swapped.
- **Installation.** Playwright drives only its own patched Firefox, about 110 MB, tied to the pinned `playwright-core` revision: every Playwright bump means a new download. Settings shows the exact command, a **Check again** button, and **Install**, which downloads into the app's own `<userData>/browsers` folder through a utility-process host whose worker thread runs `playwright-core`'s own installer (`Electron in Node mode` is unavailable because packaged builds disable the runAsNode fuse; `child_process.fork` is replaced only inside that host). Nothing downloads without a click.
- Verify on both engines: headed recording and the toolbar's checks, attach for re-record, re-pick, screenshot masking, the proxy, exact-origin client certificates and cancellation. Record in one engine and replay in the other for the shared fixtures.
- CI installs Firefox next to Chromium and runs the browser fixtures with each engine required (`APIWEAVE_TEST_BROWSER`), so a missing binary fails instead of skipping.

**Exit:** login, repair and CLI replay pass on both engines in CI.

### M5 — Legacy environments (M)

Old intranets fail before the first click for reasons a recorder cannot see.

- **HTTP authentication.** Basic and Digest prompts are not page content: nothing typed into them is recorded, and a headless run gets a 401. Add browser sign-in credentials per **origin** — username from the environment, password from a secret — passed as Playwright's `httpCredentials` array with `origin` always set, so credentials never go to another host that answers 401. A recording that meets a 401 with `WWW-Authenticate` on the main page says which origin needs credentials. NTLM and Negotiate (Windows integrated sign-in) need Chromium's `--auth-server-allowlist` and Firefox's `network.negotiate-auth.trusted-uris`; prove them on a Windows domain test machine before claiming them.
- **Locale and time zone.** A run uses the machine's locale, so a check recorded on a French desktop (`20/12/2026`, `1 234,50 €`) fails on an English CI runner. Store the recording's `locale` and `timezoneId` with the workflow's browser settings and apply them to every run and replay. Fixture: the same date and amount check in two locales.
- **Certificates and encodings.** Keep the documented trust limits; add fixtures for a self-signed intranet with `--insecure`, and for Windows-1252 and Shift_JIS pages whose names reach locators.
- **Permissions.** Geolocation, notification and clipboard prompts are denied by default in a Playwright context. A page that needs one is listed in the run result; granting is an explicit per-workflow setting.

**Exit:** a Basic-auth intranet records and replays with a secret, and the two-locale fixture passes on a runner set to the other locale.

### M6 — Controls on old and changing pages (L)

- Prefer unique role and name, labels and stable test IDs. For sparse HTML, evaluate stable `id`, form and field `name`, control type, image `alt`, `title`, fieldset legend and row or header context. Cover clickable cells, image buttons, links with `javascript:` URLs, repeated forms, duplicate IDs, and generated ASP.NET or JSF IDs. Never store inline scripts, hidden form state or session IDs.
- At capture, confirm that the chosen locator resolves to the element the user touched or its intended control. For repeated controls, require the right container too. Indices, CSS paths and truncated text are repair hints, not identities.
- Resolve frames one level at a time — named `frame`, nested and cross-origin `iframe`, frames replaced after a postback — and scope checks, pickers and secret classification to the same frame. Today one CSS frame is structured and deeper paths survive as raw selectors.
- Before acting, require exactly one target in the expected frame and origin. Stop on several candidates, a missing frame or an unexpected origin. No `.first()`, `force` or coordinate fallback. Evaluate Playwright's `locateOnlyVisible` context option for pages with hidden template rows, applied identically to recording and replay.

**Exit:** A02 moved is edited once; A02 removed, duplicated, or behind a swapped frame origin causes zero writes and names the failing scope.

### M7 — Typing and outcomes (L)

- **Key-driven fields.** Add a per-step "type key by key" option that replays with `pressSequentially`. Turn it on at record time when the field has key listeners: an `addInitScript` observer, present in every frame on both engines, notes `keydown`/`keypress`/`keyup` listeners and inline `on*` attributes per element and answers the same at-receipt question as the password check. The observer reports booleans only — never keys, values or clipboard contents. CDP's listener inspection is rejected because Firefox lacks it. Cover masks, live search, autocomplete, IME composition, paste and rich text.
- **Postbacks and partial updates.** Cover `form.submit()`, `__doPostBack`, `onchange` auto-submit, UpdatePanel-style partial updates, redirects, back and forward, hash routing and hydration. The initiating gesture is replayed once; no second submit is synthesized.
- **Outcome checks.** Extend automatic checks to the document the action changed (today an action inside a frame gets none), and to changed fields and selected rows, not only paths and landmarks. Match paths on segments (`/paid` is not `/paid-later`), exclude test data and sensitive URL parts, and prefer bounded conditions to sleeps or network idle. A timeout after a possible write reads **Outcome unknown** and requires review before a rerun.

**Combined legacy acceptance test:** a no-doctype order system with named navigation and content frames, behind Basic auth. Pick a customer with a key-driven search, choose a country that posts back and replaces the city list, choose a city, edit order A02 after a sort, and submit. Verify the customer, city, order, exactly one server write and a confirmation in the content frame. Repeat with a delayed partial update, then with A02 removed: the last run stops without writing. In M9, repeat with an image button and verify the submitted coordinates.

### M8 — Windows, dialogs and login (L)

- **Pages.** Using M3's tracking, give each page a logical ID, tie a new page to the step that opened it, arm the wait before acting, and record switches, closes and returns to the opener. Never pick "the newest tab". Page scope shows on each step and survives Call workflow, inspection, re-pick and re-record.
- **Login.** Fixtures with two local origins: redirect and popup SSO, `target="_blank"`, `noopener`, child-to-parent messages, popup self-close, session expiry, denied login and a blocked popup. Success is the authenticated state back on the application. Host approvals apply to the page and frame that receive a secret. MFA, CAPTCHA, hardware keys and OS prompts are **manual checkpoints**, flagged before an unattended CI run starts.
- **Dialogs.** Today every `confirm` and `prompt` is answered OK while recording, so a user cannot record the Cancel path and a confirmation they did not mean still runs. Show the dialog's message and **OK / Cancel** in APIWeave's recording bar (the page is blocked meanwhile), answer with the user's choice, and cancel on timeout or Stop. A `prompt` answer goes through the same templating as a fill. Replay answers as recorded and reports an unexpected dialog.

**Exit:** login returns to the right window and the next step acts as the right account; an extra window, missing callback or wrong destination stops safely; a cancelled confirmation causes zero writes.

### M9 — Files, hover and gestures (L)

| Interaction | Capture and replay | Proof required |
| --- | --- | --- |
| Upload | The M0 gap becomes an `upload` step bound to a named fixture: a file chosen explicitly in the desktop app, or a path given to the CLI. File access is limited to those bindings. | Single, multiple, replace, cancel, missing binding. No path, private file name or bytes in the workflow. |
| Download | Arm the event before the trigger, wait for completion, optionally check size or content in a temporary folder, then delete it. | Missing, cancelled, empty and delayed downloads fail. |
| Hover | Playwright emits no hover in this mode, so APIWeave offers it: the M7 observer notes that a clicked element became visible only under a hovered ancestor, and the recording inserts that hover — or marks **Needs review** when it cannot tell which ancestor. | CSS flyout, nested menu, menu that closes on a timer. |
| Image buttons, image maps, SVG, sliders | Capture the element-relative offset through the observer (the recorder only gives one for canvas). An `<area>` replays as a click on its `<img>` at the centre of its shape. Refuse when the element's size changed. | Coordinates submitted, map region reached, zoom and resize refused. |
| Drag, scroll | Source and destination locators for drag; scroll only when it loads content a later step needs. | Sortable list order, virtualized row, cancelled drag. |

Page messages from the observer are untrusted: bounded in size and rate, reconciled with recorder actions, and never a DOM dump or raw pointer stream. Freehand drawing and remote-desktop canvases need their own proof before any claim.

## Release gates

1. **Every change:** require Chromium and Playwright Firefox for applicable tests. Before M4, launch Firefox from tests only; before M3, report isolated Firefox probes separately from full replay. From M4, require both engines in CI. Run `npm test`, `npm run typecheck`, `npm run lint` and `npm run build:app` from `app/`; verify installers when packaging changes. The Chrome CLI smoke job stays.
2. **Every release:** headed recording and headless replay on Windows, macOS and Linux; installed Chrome and Edge smoke tests; a packaged desktop-to-CLI export; fresh install with the browser missing. Every Playwright upgrade re-captures sanitized recorder payloads and re-runs the M0 leak tests before anything else.
3. **Reliability bar (after M9):** 30 consecutive fresh runs per engine of the login, reordered table, postback, key-driven search, popup and upload journeys, with seeded timing variation and no retries. Zero unintended writes, leaked markers, duplicate actions or false passes. Passes, failures, unsupported actions and unexpected gaps are reported separately. This is a regression gate, not a universal guarantee.
4. **Real sites:** with permission, a legacy intranet, a server-rendered business app and an SPA, in disposable environments with test accounts. Each reproducible failure becomes a fixture.
5. **Contract:** the feature guide, known limitations, Settings, CLI help, tutorials and the MCP guide are updated with each capability, using the four support levels above.

## Research behind the decisions

- Playwright 1.64.1's bundled recorder (`playwright-core/lib/coreBundle.js`: `positionForEvent`, `_shouldGenerateKeyPressFor`, `onInput`) and the probes above establish what the recorder emits.
- [MDN: quirks and standards modes](https://developer.mozilla.org/en-US/docs/Web/HTML/Guides/Quirks_mode_and_standards_mode), [form submission](https://developer.mozilla.org/en-US/docs/Web/API/HTMLFormElement/submit_event), [image submit coordinates](https://developer.mozilla.org/en-US/docs/Glossary/Submit_button), [Firefox 56 removing `showModalDialog`](https://developer.mozilla.org/en-US/docs/Mozilla/Firefox/Releases/56) and [ASP.NET partial updates](https://learn.microsoft.com/en-us/aspnet/web-forms/overview/older-versions-getting-started/aspnet-ajax/understanding-partial-page-updates-with-asp-net-ajax) inform the legacy fixtures and exclusions.
- [Playwright: browsers](https://playwright.dev/docs/browsers), [BrowserContext](https://playwright.dev/docs/api/class-browsercontext), [request timing](https://playwright.dev/docs/api/class-request#request-frame) and [pages](https://playwright.dev/docs/pages) cover the patched Firefox, window closing and popup timing.
- [Browser context options](https://playwright.dev/docs/api/class-browser#browser-new-context) document `httpCredentials` with per-origin entries, `locale`, `timezoneId`, `permissions` and `locateOnlyVisible`.
- [Code generation](https://playwright.dev/docs/codegen-intro), [locators](https://playwright.dev/docs/locators), [FrameLocator](https://playwright.dev/docs/api/class-framelocator) and [actionability](https://playwright.dev/docs/actionability) inform target selection and strictness.
- [Input actions](https://playwright.dev/docs/input), [navigation and hydration](https://playwright.dev/docs/navigations), [MDN input events](https://developer.mozilla.org/en-US/docs/Web/API/Element/input_event) and [Chrome Recorder's reference](https://developer.chrome.com/docs/devtools/recorder/reference) inform typing, hover and guided capture.
- [Dialogs](https://playwright.dev/docs/dialogs), [authentication](https://playwright.dev/docs/auth), [downloads](https://playwright.dev/docs/downloads) and the [HTML file-input specification](https://html.spec.whatwg.org/multipage/input.html#fakepath-srsly) cover blocking prompts, session state, downloads and fake paths.
