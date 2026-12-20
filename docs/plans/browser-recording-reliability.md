# Browser recording reliability: legacy and modern sites

**Status:** Proposed · 20 December 2026 · Baseline `c92fe537` · Follow-up to the [browser steps plan](browser-steps-plan.md)

**First delivery:** prevent password disclosure when a form reuses a field, and turn the reproduction into a regression test. Ship that fix independently of Firefox and the other improvements.

The goal is to record a real task once, replay it against a fresh browser, and verify the same result. A user who clicks **Edit** on order A02 should still edit A02 after a table sort. If the recorder cannot establish which order the user meant, replay must stop before clicking.

## Decisions

- Target sites that work in current Chromium and **Playwright Firefox**, including HTML from the 2000s and 2010s. Keep installed Chrome and Edge. Exclude Internet Explorer, IE mode, obsolete plug-ins and stock Firefox. WebKit is outside this plan.
- Keep recording automatic. When an action cannot be captured faithfully, mark the exact gap and offer guided repair. Never switch to a different target, force a click, or retry a possibly completed submission to make a run pass.
- Preserve one editable node per action or check, one ordered browser chain, a fresh profile per run, and the same runner for desktop and CLI. Multiple pages share a context and execute in sequence.
- Recording, file selection and repair remain privileged desktop actions. Keep the existing workflow save, undo and secret mechanisms. An agent, imported workflow or web page cannot grant itself access to local files, credentials or browser settings.

## Evidence from this checkout

The [current feature guide](../features/browser-steps.md) and [limitations](../reference/known-limitations.md#browser-steps) describe a one-page recorder. The implementation uses `playwright-core` **1.64.1**, including private `_startRecording` and `_stopRecording` methods. The targeted baseline passed **363 tests in 25 files** with `APIWEAVE_TEST_BROWSER=chromium`.

I also served ten synthetic HTML cases over loopback on Linux. A temporary harness drove `BrowserRecording.start`, collected the latest config for each step ID, and ran the steps in a fresh `BrowserSession` with `runBrowserStep`. The pages set their title to report what actually happened. The harness used a two-second replay timeout per step, no real accounts, and no workflow persistence. These are observations from small headless probes, not coverage claims for whole frameworks.

| Case | Chromium 156.0.8078.4 result | Regression to keep |
| --- | --- | --- |
| Two-stage form replaces a text field with a password field under the same `data-testid` | The second fill reached the recording listener as a literal synthetic password. Capture only; no replay. | Inspect **every** emitted update, including partial typing. |
| No-doctype table with three identical Edit buttons; reorder rows before replay | Correctly selected A02 using a row-scoped locator. | Also remove A02 and duplicate it. Neither case may activate another row. |
| `<frameset>` with named `<frame>` panes and inline `onclick` | Submit in `main` replayed correctly. | Add nested, navigated and cross-origin panes; verify the changed pane. |
| Input whose `onkeyup` copies text to the title | Replay passed but the title stayed empty. | Assert the handler's output alongside the field value. |
| 300 × 100 canvas; left zone ends at x=80 | Click at (20, 50) replayed on the right and passed. | Assert the selected zone. Resize or move the control and test refusal where geometry is uncertain. |
| Button inside an open shadow root | Replayed correctly. | Retain coverage across host replacement. |
| CSS menu visible only on hover | Captured the child click alone; replay timed out. | Verify the menu opens first. |
| Login popup that updates its opener | Recording warned and omitted the popup action; replay rejected the new window. | Check both the popup action and authenticated state on the original page. |
| File input populated with Playwright `setInputFiles` | Recorded a `fill` with a fake path, then failed. | Exercise the native chooser separately. This observation concerns programmatic selection. |
| Link with the `download` attribute | Recorded a click with no download assertion. | Make a canceled download fail the workflow. |

**Firefox feasibility.** In a temporary in-memory build I changed only the launch engine to Playwright Firefox 157.0 (revision 1555). The recorder produced actions for the same fixtures, including the password problem. All nine attempted replays failed on the initial navigation step. `step.ts` calls `newCDPSession` after an action to find extra tabs; Firefox explicitly rejects that call. This also means a failure can be reported **after** an action took effect.

In a second experiment I replaced the CDP check in memory with an immediate count of `context.pages()`. The table, frameset and shadow-root cases then replayed correctly, but the login click **passed with the user still signed out**. The count missed the popup. This rules out a simple page-count replacement. The keyboard and canvas errors also reproduced. Direct Playwright experiments on both engines confirmed that `pressSequentially` triggered the key handler, and that the recorder supplied `position: { x: 20, y: 50 }` for the canvas. Passing that position to `click` selected the correct zone.

**Legacy image buttons need their own test.** A separate Playwright probe in both engines used `<input type="image" name="region">` sized 300 × 100. Clicking at (20, 50) produced `region.x=20&region.y=50` in the form data. A center click produced `region.x=150&region.y=50`. Both recorder events for the original click omitted `position`. Preserving Playwright's canvas position alone cannot fix this case. Capture the offset at the image when possible, or mark the step for guided repair before replay.

### Where to change the product

| Area | Starting points under `app/` | Finding |
| --- | --- | --- |
| Capture | [recording.ts](../../app/core/runner/browser/recording.ts), [recorded.ts](../../app/core/runner/browser/recorded.ts), [recording_values.ts](../../app/core/runner/browser/recording_values.ts) | Password status is cached by selector for the session. The event reader drops position. Some conversion cases silently skip, and queue errors can disappear. Dialogs are accepted automatically. |
| Target and outcome | [selector_parse.ts](../../app/core/runner/browser/selector_parse.ts), [better_selector.ts](../../app/core/runner/browser/better_selector.ts), [locator.ts](../../app/core/runner/browser/locator.ts), [outcome_check.ts](../../app/core/runner/browser/outcome_check.ts) | One CSS frame is structured; more complex paths can survive as raw selectors. Frame actions miss automatic checks. A changed path or a small set of landmarks drives most automatic checks. |
| Replay | [session.ts](../../app/core/runner/browser/session.ts), [step.ts](../../app/core/runner/browser/step.ts), [capture.ts](../../app/core/runner/browser/capture.ts) | One page, Chromium launch, CDP tab cleanup, ordinary `fill`, center clicks. Secret fills already check page and owning frame hosts. Preserve those checks. |
| Repair and delivery | [browser_recording_service.ts](../../app/core/services/browser_recording_service.ts), [browser_replay.ts](../../app/core/services/browser_replay.ts), [useBrowserRecording.ts](../../app/src/hooks/useBrowserRecording.ts) | Re-pick, re-record and insert already exist. Extend these, including recovery after reload. A temporary toast cannot identify a missing step later. |

## Delivery sequence

Each phase ends in a usable change with its own tests. Add new actions only when recording, editing, validation, execution, diagnostics, export and CLI replay work together.

### 1. Protect sensitive input and remove unsafe defaults

1. Reproduce the two-stage form in `core/runner/browser/__tests__/recording.test.ts`: type ordinary text, replace the element with a password input with the same test ID, then type a unique synthetic marker. Repeat on navigation, same-node type changes, frame replacement and fast submit. Assert that no partial or whole marker reaches the listener, even before Stop.
2. Remove session-wide reuse of a negative password classification. Classify each edit at the point of input, scoped to the actual document, frame and field. A selector lookup after a re-render alone cannot prove what the user typed into. If identity or sensitivity is uncertain, withhold the value and require a secret. Keep an edit sensitive through a show-password toggle. Handle password autocomplete, OTP and user-designated private fields. Keep secret resolution in main.
3. Identify file inputs before text conversion even if the event says `fill`. Until upload support ships, show a blocking gap. Discard paths, filenames and payloads. Apply the same caution to prompt values, login callback parameters, checks and generated locator text.
4. Replace unconditional OK for `confirm`, `prompt` and `beforeunload` with a bounded desktop decision. Capture the actual choice, scope it to its page and trigger, and cancel safely on timeout or Stop. Unexpected replay dialogs must be resolved safely and reported. Cover page-load and delayed dialogs, consecutive dialogs, Cancel and prompt defaults. Keep sensitive prompt answers out of configs.

**Exit:** the original reproduction fails before the fix and passes afterward. Test synthetic markers across UI events, auto-save, logs, run results, screenshots, ARIA, CLI reports, agent reads, Git and exports. Inspect pixels with controlled test patterns or omit the screenshot if safe masking cannot be established. A canceled confirmation produces zero writes on the fixture server.

### 2. Make gaps visible and prove replay outcomes

- Turn the probes into permanent local fixtures. Record realistic input, stop, serialize through the actual schema, reopen, replay in a clean browser and compare independent page or server state. Count writes and record the affected row ID. Include negative controls where the same click succeeds but the app does nothing.
- Keep one adapter around the pinned recorder. Validate incoming action and signal shapes. Distinguish known noise, merged input, accepted steps, unsupported actions and processing failures. Add safe reason codes and sequence numbers. A malformed event, dropped update or failed handler must never leave an earlier partial value looking complete.
- Keep a blocking, editable **Needs review** entry at the missing action's position through auto-save, reload, export and import. Offer **Re-pick element**, **Re-record from here**, **Insert step** or explicit removal. Refuse unresolved recordings before execution in desktop and CI. Report skipped observations separately from missing user actions.
- Test rapid typing, consecutive clicks, keyboard-triggered clicks, Stop immediately after input, page close, crash, slow observers, renderer reload and cancellation during re-record. Drain pending updates in order with a deadline. If final delivery cannot be proved, mark the recording incomplete. Preserve undo and avoid reviving deleted steps.

**Exit:** every expected fixture interaction has a step, an intentional merge or a visible explanation. Intentional gaps survive reopening; interrupted flows cannot report success. Changing the fixture to ignore a submission causes the test to fail.

**Example repair:** after Stop the user sees “12 steps recorded · 1 needs review”. Selecting the issue focuses the gap between **Open menu** and **Choose report**. If two menu items match, show “Two reports match in the main frame. Choose the one you used.” Re-pick highlights the target without clicking it. Show the proposed scope, require confirmation and apply one undoable edit through `WorkflowContext`. If repair requires a replay, preview which earlier steps will run before asking for approval.

### 3. Run the same flows in Chromium and Firefox

- Add `firefox` to [BrowserChannelSchema](../../app/shared/zod-schemas/BrowserChannelSchema.ts), detection, launch, settings, CLI `--browser`, test selection and packaging smoke tests. Use `firefox.launch()` with the matching Playwright browser. Show explicit setup instructions and a recheck if missing; keep downloads opt-in. Never silently change an explicitly selected engine.
- Move tab tracking to the session. Subscribe to context `page`, opener `popup`, navigation and close events **before** actions. Deduplicate by page identity. Until multi-page steps ship, fail clearly on unexpected pages. Preserve the slow-window case in [executor_browser.test.ts](../../app/core/runner/__tests__/executor_browser.test.ts#L562). Checking `context.pages()` only when a click returns can miss a slow popup.
- Treat late, closed and unowned pages as explicit test cases. Test an initial response delayed past the action, `about:blank` followed by a redirect, a popup that closes immediately and two simultaneous windows. Evaluate context navigation requests as an early signal only: some arrive before a frame exists. Retain the Chromium guard until the replacement passes its timing tests. Do not advertise Firefox parity where observation is incomplete.
- Verify headed recording and toolbar assertions, attach, re-pick, headless replay, screenshot masking, proxy settings, exact-origin client certificates and cancellation on both engines. Report unsupported capabilities before a run. Include Chromium → Firefox and Firefox → Chromium replay for shared controls.

**Exit:** both required browser jobs launch real binaries and fail if unavailable. A normal navigation, login, repair and CLI replay succeed on each. A delayed unexpected window cannot redirect actions to the wrong page.

### 4. Identify controls reliably on old and changing pages

- Prefer unique role/name, labels and stable test IDs. For sparse HTML evaluate stable `id`, form and field `name`, control type, image `alt`, `title`, fieldset legend and row/header context. Include clickable table cells, image buttons, image maps, links with inline JavaScript, repeated forms and duplicate IDs. Avoid storing inline scripts, hidden form state or volatile session IDs.
- Confirm the candidate resolves to the original element or its intended interactive ancestor at capture. For repeated controls, require the right container as well as the button. Test generated ASP.NET/JSF IDs, reordered grids, translated labels, non-ASCII values and Windows-1252 pages. Treat unstable indices, CSS paths and truncated text as repair hints where identity is weak.
- Resolve each frame in order, including named `frame`, nested `iframe`, cross-origin frames and frames replaced after a postback. Scope checks, pickers, secret classification and diagnostics to the same frame. Use open shadow roots where supported. If a closed root exposes no stable external control, flag it.
- Before dispatch require one valid target in the expected context. Stop for conflicting identity, multiple candidates, an unexpected origin or a missing frame. Use Playwright's strict actions and bounded waits; avoid `.first()`, `force`, fuzzy substitutions and screen-coordinate fallbacks. Revalidate after detachment. For unsafe ambiguity, stop the dependent chain even when ordinary assertion failures can continue.

**Exit:** moving A02 still edits A02 exactly once. Removing or duplicating A02, swapping frame origins or replacing a target with a different action causes zero unintended writes. Desktop names the failing scope and offers repair; CI identifies the same step without confidential text.

### 5. Preserve input behavior and wait for meaningful changes

- Keep ordinary `fill` for normal fields. Add an editable sequential typing option for key-driven widgets, with defined clearing, focus and blur behavior. Detect strong evidence such as an inline key handler; offer guided selection when listeners are opaque. Test masked dates, autocomplete, delegated handlers, Enter/Tab/Shift+Tab, shortcuts, IME composition, paste, autofill, Unicode, rich text, selection and edit-in-place. Never persist a character-by-character key log.
- Preserve focus clicks that open a picker or change state. Merge plain focus and typing only when safe. Cover radio buttons, checkbox-state checks, native multi-select, custom listboxes, date pickers, range controls and `onchange` auto-submit. Validate committed values or observable effects after re-render.
- Exercise normal form submits, `form.submit()`, `__doPostBack`, partial panel updates, redirects, history back/forward, reload, hash routing, hydration, overlays and virtualized lists. Replay the initiating gesture once. Do not synthesize a second submit or store hidden state as a step.
- Capture an outcome in the affected document: route, heading, dialog, changed field, selected row, new page, completed download or explicit user check. Separate readiness from success. Prefer bounded conditions over fixed sleeps and network silence. Exclude user data, ephemeral markup and sensitive URL parts. Distinguish `/paid` from `/paid-later` and `?next=/paid`.
- When attribution is unclear, offer **Add check** at that point. A recorded action with no verified effect should say so. A timeout after a possible write must say **Outcome unknown** and require review before any repeat.

**Exit:** the key-handler fixture, a same-URL form postback and a delayed SPA wizard achieve the same final state across varying delays. Suppressing the expected response fails the check. No duplicate submissions.

**Combined legacy acceptance test:** open a no-doctype order system with named navigation and content frames. Select a customer using a keyboard-driven search. Choose a country that posts the form and replaces the city list. Select a city, edit order A02 after a sort, and submit via an image button. Verify the exact customer, city, order and image coordinates on the test server, one committed change, and a confirmation in the content frame. Repeat with a delayed partial update, then with A02 removed. The last case must stop without writing.

### 6. Follow login, tabs and popups

Use the session's page tracking to assign logical page IDs. Tie a new page to the action that opened it and arm the wait before dispatch. Track switches, named-window reuse, closures and returns to the opener. Never pick the most recent tab by index. Keep the workflow sequential and make page scope visible on relevant steps. Preserve page identity through nested workflows, inspection, re-pick and re-record.

Test redirect and popup SSO with two local origins, `target="_blank"`, `noopener`, child-to-parent messages, popup self-close, session expiry, denied login and a blocked popup. Check the authenticated state back on the application. Apply host approvals to the actual page and owning frame before any sensitive transfer. Avoid persisted login state, tokens or callback codes. MFA, CAPTCHA, hardware keys and operating-system prompts may require a human checkpoint; identify that requirement before unattended CI executes the flow.

**Exit:** login returns to the correct window and the next action reaches the correct account. An extra window, missing callback or wrong destination stops safely. The repair preview warns that replaying prior steps can repeat real side effects.

### 7. Support files, hover and complex gestures

| Interaction | Capture and replay | Proof required |
| --- | --- | --- |
| Upload | Map file chooser or file-input activity to a named fixture binding. Resolve via explicit desktop selection or CI configuration. Restrict file access to approved bindings and destinations. | Single, multiple, replacement, cancel, missing binding and unauthorized destination. No local path, filename from a private file or bytes in the workflow. |
| Download | Arm the event before the trigger, wait for completion, optionally verify size or expected content in a controlled temporary location, then clean up. | Missing, canceled, zero-byte when unexpected, delayed and multiple downloads. No silent success from the click alone. |
| Hover, scroll, drag | Retain hover that reveals a used control and scroll that loads needed content. Offer explicit capture when ambiguous. Prefer source and destination locators for drag. | CSS flyout, nested scroller, virtualized row, sortable list and canceled drag. Verify resulting selection or order. |
| Canvas, image map, SVG, slider | Prefer addressable elements. Preserve element-relative position when meaningful; check dimensions, scale, clipping and target identity. Require review when the same pixels could mean something else. | Left/right fixture, zoom, resize, CSS transforms and nested frame. A changed coordinate system must never cause a guessed click. |

Use public Playwright events first. Where the recorder omits evidence, test a narrowly scoped `addInitScript` observer for field type, focus, composition, hover and pointer boundaries. Treat page messages as untrusted, bound their size and rate, and reconcile them with recorder actions. No general DOM dumps, clipboard collection or raw pointer stream. If events cannot be correlated reliably, use guided capture. Freehand drawing and opaque remote desktops need separate proof before claiming support.

## Release gates

1. **Per change:** run the relevant fixtures on Chromium and Playwright Firefox with an explicitly required engine. Extend [quality.yml](../../.github/workflows/quality.yml) so the binaries are installed before those tests. Retain Chrome CLI smoke coverage. Run `npm test`, `npm run typecheck`, `npm run lint`, `npm run build:app` and installer verification from `app/`.
2. **Per release:** test headed recording and headless replay on Windows, macOS and Linux; smoke-test installed Chrome and Edge where available. Include fresh installs, missing binaries, managed proxies and a packaged desktop-to-CLI export. Re-capture sanitized recorder payloads on every Playwright upgrade.
3. **Proposed reliability bar:** 30 consecutive fresh runs per engine for the critical login, reordered table, postback, keyboard, popup and file journeys with seeded timing variation. No retries to hide failures. Report passes, failures, skipped cases, unsupported actions, unexpected gaps and wrong outcomes separately. Require zero unintended writes, exposed test secrets, duplicate actions or false passes in the suite. This threshold is a regression gate, not a universal guarantee.
4. **Real-site validation:** with permission, repeat representative tasks on a legacy intranet, a server-rendered business app and a dynamic SPA in disposable test environments. Use dedicated accounts and reversible test data. Record the browser, OS, outcome, repairs needed and sanitized failure reason. Turn each reproducible failure into a local fixture.
5. **User-facing contract:** update the feature guide, known limitations, browser settings, CLI help, tutorials and MCP authoring guidance with each capability. Publish coverage as **automatic**, **guided**, **manual checkpoint** or **unsupported** per engine. Never claim support for a site based on its publication year.

## Research behind the decisions

- [MDN: quirks and standards modes](https://developer.mozilla.org/en-US/docs/Web/HTML/Guides/Quirks_mode_and_standards_mode), [form submission](https://developer.mozilla.org/en-US/docs/Web/API/HTMLFormElement/submit_event), [image submit coordinates](https://developer.mozilla.org/en-US/docs/Glossary/Submit_button) and [Microsoft: ASP.NET partial updates](https://learn.microsoft.com/en-us/aspnet/web-forms/overview/older-versions-getting-started/aspnet-ajax/understanding-partial-page-updates-with-asp-net-ajax) inform the legacy fixtures.
- [Playwright: browsers](https://playwright.dev/docs/browsers), [BrowserContext](https://playwright.dev/docs/api/class-browsercontext), [request timing](https://playwright.dev/docs/api/class-request#request-frame) and [pages](https://playwright.dev/docs/pages) document the patched Firefox build, Chromium-only CDP, frame initialization and popup timing.
- [Code generation](https://playwright.dev/docs/codegen-intro), [locators](https://playwright.dev/docs/locators), [FrameLocator](https://playwright.dev/docs/api/class-framelocator) and [actionability](https://playwright.dev/docs/actionability) inform target selection, strictness and the limits of shadow DOM support.
- [Input actions](https://playwright.dev/docs/input), [navigation and hydration](https://playwright.dev/docs/navigations), [MDN input events](https://developer.mozilla.org/en-US/docs/Web/API/Element/input_event) and [Chrome Recorder's reference](https://developer.chrome.com/docs/devtools/recorder/reference) inform keyboard, hover and guided capture decisions.
- [Dialogs](https://playwright.dev/docs/dialogs), [authentication](https://playwright.dev/docs/auth), [downloads](https://playwright.dev/docs/downloads) and the [HTML file-input specification](https://html.spec.whatwg.org/multipage/input.html#fakepath-srsly) cover blocking prompts, sensitive session state, download lifetime and fake paths.
