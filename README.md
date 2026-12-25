

https://github.com/user-attachments/assets/6b60b295-0e10-4868-b71c-7f4e6e203917

<div align="center">

# APIWeave

**End-to-end API tests your coding agent can build, run and debug, on a canvas you can see.**

[![Latest release](https://img.shields.io/github/v/release/Kaysharp42/apiweave?label=release)](https://github.com/Kaysharp42/apiweave/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Platforms](https://img.shields.io/badge/platforms-Windows%20%7C%20macOS%20%7C%20Linux-informational)
![MCP](https://img.shields.io/badge/MCP-ready-8A2BE2)

[Install](#install) · [Tour](#at-a-glance) · [Agents](#connect-your-coding-agents) · [e2e prompt](#test-with-one-command-apiweavee2e) · [Docs](docs/README.md) · [Changelog](CHANGELOG.md)

</div>

---

Your agent writes the endpoint. APIWeave answers whether the journey works: sign up, log in, add to cart, pay, then read the order back. Tests are **workflows on a canvas**: requests, assertions and extracted values, with browser steps on the same graph. A local **MCP server** lets Claude Code, Codex, OpenCode, Cursor, VS Code and Claude Desktop build or repair those graphs. In OpenCode, type `/apiweave:e2e "checkout flow"`; in Claude Code, type `/mcp__apiweave__e2e "checkout flow"`. Runs and evidence stay on your machine.

<a name="why-apiweave"></a>
<a name="how-it-works"></a>

## At a glance

![The annotated APIWeave window: sidebar, canvas mid-run, Runs panel and status bar](https://apiweave.app/media/screens/hero-window.webp)

![Clicking Run and watching the request and Assertion turn green while the status bar reports the result](https://apiweave.app/media/docs/first-workflow-run.webp)

[![The APIWeave trailer: browser steps being recorded on a demo shop's product page](https://apiweave.app/media/posters/promo.webp)](https://apiweave.app/media/video/promo.mp4)

[![The narrated APIWeave tour: a failed run whose evidence shows €80.10 expected and €72.09 found](https://apiweave.app/media/posters/tour.webp)](https://apiweave.app/media/video/tour.mp4)

The images mostly show a local ShopFlow demo at `127.0.0.1:8990`; it is not part of the app. The CI image runs an offline workspace and the git images use a simulated remote. A new install starts empty, and the first workflow below uses a public endpoint. Animated loops play inline; the three MP4 clips open from their posters: the trailer (1:04, 7 MB), the narrated tour in eleven chapters (2:22, 21 MB) and the `apiweave run` clip under CI.

## Contents

[Install](#install) · [First workflow](#your-first-workflow) · [Canvas](#work-on-the-canvas) · [Protocols](#every-protocol-on-one-canvas) · [Scripts and reuse](#scripts-retries-and-reuse) · [Variables](#variables-that-chain-requests) · [Secrets](#environments-and-secrets) · [Browser](#record-a-browser-flow) · [Runs](#run-read-and-rerun) · [Agents](#connect-your-coding-agents) · [Projects](#organise-into-projects) · [Import](#import-what-you-already-have) · [Git](#keep-tests-in-git) · [CI](#run-in-ci) · [App](#the-app-around-the-canvas) · [Docs](#documentation)

## Install

Download the installer for your OS from the **[latest release](https://github.com/Kaysharp42/apiweave/releases/latest)**. No Python, Node.js, database or Docker is needed to run the app.

| Platform | Download | Notes |
| --- | --- | --- |
| **Windows 10/11** (x64) | `APIWeave-<version>-win-x64.zip` | Extract the zip and run the `.exe` inside. Installs per-user with no admin prompt. An `.msi` is published too, for Intune and Group Policy. A bare `.exe` is attached as well; that one is the in-app updater's download. |
| **macOS 13+** | `mac-arm64.dmg` (Apple Silicon) or `mac-x64.dmg` (Intel) | Drag APIWeave to Applications. |
| **Linux** (x64, glibc 2.34+) | `.AppImage`, `.deb`, `.rpm`, `.pacman` | See the commands below. |

```bash
sudo apt install ./APIWeave-<version>-linux-amd64.deb       # Debian, Ubuntu, Mint
sudo dnf install ./APIWeave-<version>-linux-x86_64.rpm      # Fedora, RHEL, openSUSE
sudo pacman -U APIWeave-<version>-linux-x64.pacman          # Arch, Manjaro
chmod +x APIWeave-<version>-linux-x86_64.AppImage && ./APIWeave-<version>-linux-x86_64.AppImage
```

1. Open the app. It lands on **Welcome to APIWeave**, with **New workflow**, **Start tutorial**, **Open from git…** and an **Optional setup** list you can skip. No login is asked for.
2. For Linux, install FUSE 2 if the AppImage asks for it, or run with `--appimage-extract-and-run`.
3. If the build you downloaded has no signature, Windows SmartScreen warns once (**More info → Run anyway**) and macOS needs right-click **Open**.
4. The sidebar footer shows the version; **Settings › About** shows the **Data folder**, and **Reveal** opens it.
5. The app tells you about new versions. An AppImage can also be updated with AppImageUpdate or [AppManager](https://github.com/kem-a/AppManager), which skip the app's update signature check.

The full guide, first-launch details and troubleshooting are in [Installation](docs/getting-started/installation.md#download-the-installer).

## Your first workflow

1. Click **New workflow**. A **Start** and an **End** node arrive connected.
2. Open **Add nodes** with the plus button at the bottom-right, then drag **GET request** from **HTTP requests** onto the canvas.
3. Set the URL to `https://httpbin.org/get` and drag from Start's output handle to the request's input handle.
4. Add an **Assertion** from **Validation**, and set **Source** to **Status code**, **Operator** to `equals`, **Expected value** to `200`.
5. Leave the environment picker on **No environment** and click **Run**. The request shows **200 OK · 1 passed**, the status bar reads **Last run passed**, and the run appears in the **Runs** tab.

![Clicking New workflow, dragging GET request from Add nodes and connecting it to Start](https://apiweave.app/media/docs/first-workflow-add.webp)

![The Assertion node's Rules tab with Source set to Status code and Expected value 200](https://apiweave.app/media/screens/first-workflow-assertion.webp)

![Typing double braces in a URL opens the autocomplete list of variables, environment values and secret names](https://apiweave.app/media/docs/first-workflow-autocomplete.webp)

Typing `{{` in any field opens the list of variables, environment values and secret names. The images show the same flow in the demo workspace. [Your First Workflow](docs/getting-started/first-workflow.md#build-and-run-in-five-steps) walks the public-endpoint version, then adds a secret.

## Work on the canvas

The canvas is the editor: a toolbar that never wraps, an Add nodes palette, the node editor and a version history that also covers agent edits.

1. Right-click empty canvas, type `assert` in **Add node…**, use `↓` to highlight **Assertion** (typing also matches SSE and WebSocket), then press `Enter`.
2. Press `Ctrl+K` and search: the palette lists commands, then this workspace's workflows and nodes once you type two characters.
3. Select two nodes and press `Ctrl+G` (**Frame selection**) to move them as one; **Note** and **Frame** live under **Annotations** and **Layout**.
4. Double-click a node to open its editor. **Previous** and **Next** walk the workflow, and a fork asks which branch to follow.
5. Open **Version history** (the clock-with-arrow button) to preview and **Restore** a version taken before an import, an agent edit or a restore.
6. Click the wand at the bottom-left to arrange the workflow, or point at it to pick **Rows**, **Map** or **Line**. **Map** folds a long workflow into chapters. See [Arranging a Workflow](docs/features/canvas.md#arranging-a-workflow).

![Right-clicking empty canvas, typing assert, highlighting Assertion and pressing Enter](https://apiweave.app/media/docs/canvas-quick-add.webp)

![Opening the command palette with Ctrl+K, searching for a node and jumping to it on the canvas](https://apiweave.app/media/docs/canvas-palette-jump.webp)

![Adding a note, then framing it with two nodes using Frame selection](https://apiweave.app/media/docs/canvas-frame-note.webp)

![Stepping Previous and Next through the node editor, then choosing a branch at an Assertion](https://apiweave.app/media/docs/node-editor-step-branch.webp)

![The canvas toolbar and the More actions menu that holds the controls that do not fit](https://apiweave.app/media/screens/canvas-toolbar.webp)

![The Keyboard shortcuts dialog opened with the question mark key](https://apiweave.app/media/screens/canvas-shortcuts.webp)

![The Version history dialog showing a version's Restore preview with its node changes](https://apiweave.app/media/screens/canvas-version-history.webp)

Narrow the window and controls fold into **More actions** (⋯); `?` shows every shortcut. See [The Canvas](docs/features/canvas.md#the-toolbar) and [Version History](docs/features/canvas.md#version-history).

### Save a node as a preset

1. Configure a node until it runs, click its **⋯** button and choose **Save as preset**.
2. Give it a name. It appears under **Saved presets** in **Add nodes** immediately.
3. Open another workflow, expand **Saved presets**, and drag the row onto the canvas or click it to add the node.
4. Rename a preset with the pencil or delete it with the trash on its row; **Enter** saves a rename and **Escape** cancels it.

![Save as preset on a node, the preset appearing under Saved presets, then dropping into another workflow](https://apiweave.app/media/docs/presets-save-as-preset.webp)

[Node Presets](docs/features/node-presets.md#saving-a-preset) covers the stored fields and how the library travels with a workspace.

## Every protocol on one canvas

HTTP requests, streams and gRPC calls are ordinary nodes, so one workflow can mix REST, GraphQL and a live socket.

1. Drag an HTTP request and set the method and URL; `{{env.BASE_URL}}` comes from the selected environment.
2. In **Auth**, pick **Auth type** → **OAuth 2.0** with grant **Client credentials**, or run **Get token** once for **Authorization code (PKCE)**.
3. Set **Body type** to **GraphQL**, **JSON-RPC** or **SOAP**; a SOAP envelope can also arrive from a WSDL import.

![The HTTP request editor's tab strip: Params, Auth, Headers, Body, Cookies, Scripts and Settings](https://apiweave.app/media/screens/node-http-tabs.webp)

![OAuth 2.0 auth with a grant type, a client secret name and the Get token action](https://apiweave.app/media/screens/node-http-oauth.webp)

<details>
<summary>Auth schemes, body types and stream limits</summary>

- **Auth type** offers None, Bearer token, Basic auth, API key, OAuth 2.0, AWS Signature V4, Digest and JWT Bearer.
- **Body type** offers None, JSON, Raw, Form-data, x-www-form-urlencoded, Binary, GraphQL, JSON-RPC 2.0 and SOAP 1.1/1.2.
- **gRPC** offers unary and server-streaming calls; client and bidirectional streaming are not offered.
- **SSE** and **WebSocket** collect 1 event or message by default (maximum 100) and close on a finish rule, the cap or the timeout.

</details>

[HTTP Request Node](docs/features/nodes/http.md#auth) covers every field.

### Call gRPC and stream responses

1. Add **gRPC call** and set **Target** to your server's `host:port`.
2. Choose **Schema source** → **Server reflection**, or **Proto files** to use `.proto` text stored in the workflow.
3. Click **Discover**, then pick the service and method. **Reset to skeleton** restores the generated message.
4. Set **Call type** → **Server streaming**, and wire the **ready** and **complete** handles.
5. Run. The result carries the final status, trailers and the decoded messages.

![Running Discover against server reflection, choosing a method, then reading a server-streaming call](https://apiweave.app/media/docs/node-grpc-discover.webp)

[gRPC Call Node](docs/features/nodes/grpc.md#choosing-the-schema) covers deadlines, metadata and expected status codes.

### Follow an SSE stream to a finish rule

1. Add **SSE stream** and set **SSE URL** to `{{env.BASE_URL}}/orders/{{variables.orderId}}/events`.
2. Set **Events to collect** to `5` and add a **Finish trigger**: `event` `equals` `order.shipped`.
3. Run. **ready** fires when the subscription opens; **complete** fires after the fifth event.
4. Connect **complete** to an Assertion that checks `response.body.eventCount` and the collected payload.

![An SSE stream collecting five order events, firing ready, then closing with complete](https://apiweave.app/media/docs/node-sse-stream.webp)

[SSE Stream](docs/features/nodes/streaming.md#sse-stream) lists every field. Headers are where a Bearer token belongs; secrets are refused in the URL.

### Send and collect WebSocket messages

1. Add **WebSocket** and set **WebSocket URL** to `wss://…`; credentials go in **Handshake headers**.
2. On the **Messages** tab, add the message to send and its **Type**; set **Messages to collect** and a **Finish trigger**.
3. Run. The node output lists the collected messages, `closeCode`, `closeReason` and the connection duration.

![A WebSocket node sending a subscribe message and collecting the server's reply during a run](https://apiweave.app/media/docs/node-websocket-run.webp)

[WebSocket](docs/features/nodes/streaming.md#websocket) covers subprotocols and the 1 MiB capture cap.

## Scripts, retries and reuse

A request can sign itself, repeat until a condition holds, keep a session, and call another workflow as one step.

### Script a request

1. Open an HTTP request and choose the **Scripts** tab.
2. In **Post-response script**, read a list response with `const body = aw.response.json()` and save its size with `aw.variables.set("productCount", body.items.length)`.
3. Add `aw.test("items came back", () => aw.expect(body.items.length).toBeGreaterThan(0))`; a second test can check that the first item has an ID.
4. Run, then read the **Post-response script** section above the response: tests passed, run time, any error and `console.log` output.
5. Use `{{variables.productCount}}` in a later node. A **Pre-request script** can rewrite the request or sign it with `aw.crypto.hmacSha256`.

![A post-response script reading the response body, setting a variable and passing its tests](https://apiweave.app/media/docs/scripting-post-response.webp)

[Scripting](docs/features/scripting.md#where-scripts-live) lists the `aw` API and its sandbox limits.

### Retry and poll

1. In the request's **Settings** tab, turn on **Retry this request**.
2. Set **Max attempts** to `10`, **Interval** to `800`, and **Backoff** to **Fixed**; exponential backoff also takes a **Max interval**.
3. Add an **Until** rule that reads the response: **Path** `response.body.status`, **Operator** `equals`, **Expected value** `packed`.
4. Run. The node shows how many times it sent, and the result lists every attempt.

![Turning on Retry this request, adding an Until rule and seeing Sent 6 times on the node](https://apiweave.app/media/docs/http-retry-poll.webp)

[Retries and Polling](docs/features/nodes/http.md#retries-and-polling) explains which errors are retried and how a final failure is reported.

### Reuse cookies between requests

1. Add a request that sets the cookie: `GET /preferences/currency/set?currency=EUR` answers `Set-Cookie: currency=EUR; Path=/`.
2. Add two GETs to `/preferences/currency`. Leave **Use cookie jar** on in **Settings** for both, and run: both read `EUR`.
3. Turn **Use cookie jar** off on the second read and run again: it reads the server's default, `USD`.
4. Compare the two results; both nodes and their assertions pass.

![Sending a request with Use cookie jar on to get EUR, then off to get the USD default from the local currency fixture](https://apiweave.app/media/docs/http-cookie-jar.webp)

The currency example uses a small local test server on `127.0.0.1`, not ShopFlow. [The Cookie Jar](docs/features/nodes/http.md#the-cookie-jar) covers domain, path and expiry rules.

### Call a workflow once per item

1. Add **Call workflow** and pick the target in the **Workflow** list, which holds every other workflow in the workspace.
2. Map inputs as `target variable = caller expression`, and outputs as `caller variable = sub-workflow variable`.
3. Turn on **For each** → **Run once per item**, set **Items** to `{{variables.productIds}}`, and name the **Item variable** `productId`.
4. Set **Concurrency** (1 to 16) and leave **Stop on failure** on; an output mapping becomes one array entry per item.
5. Run. The node lists each iteration, and each appears in the target's **Runs** tab.

![The Call workflow editor with its target picker, For each and explicit input and output mappings](https://apiweave.app/media/screens/node-call-for-each.webp)

![Running a For each over a list, each iteration completing, and the caller receiving an output array](https://apiweave.app/media/docs/node-call-for-each-loop.webp)

[Call Workflow](docs/features/nodes/call-workflow.md#for-each) covers environment sharing, cycle guards and the 1000-item cap.

## Variables that chain requests

Extract an id from one response and use it in the next request. Five namespaces resolve before each call.

1. Run `GET /products`, open the request, and switch the response pane to **Tree**.
2. Hover `items[0].id` and click **Save as variable**; name it `firstProductId` and press `Enter`.
3. Read it downstream as `{{variables.firstProductId}}`, for example in `GET /products/{productId}`.
4. Click **Trace variable provenance** on its card: produced by `GET /products` from `response.body.items[0].id`, consumed by the product request in its URL.
5. Type `{{` in any field to pick a variable, an environment value or a secret *name*; dynamic functions such as `{{uuid()}}` are in the **Functions** tab.

![Choosing Save as variable in the response Tree, then reading the value as a variable in the next node](https://apiweave.app/media/docs/variables-save-as-variable.webp)

![Trace variable provenance showing a variable's producer and the nodes that consume it](https://apiweave.app/media/screens/variables-provenance.webp)

![The right panel's Functions tab listing dynamic functions with their signatures and examples](https://apiweave.app/media/screens/variables-functions-tab.webp)

Paths take dot notation, RFC 9535 JSONPath (`$..id`) or XPath (`xpath:`). See [Variables and Extractors](docs/features/variables-and-extractors.md#adding-extractors-in-an-http-request).

## Environments and secrets

An environment is a named set of variables; a secret value is write-only at every layer.

1. Open **Settings › Environments**, click **New environment**, fill **Name** and the variables, then **Create environment**.
2. In an existing environment, **Import variables…** reads a `.env`, a flat JSON object or a Postman environment; leave **Secret** on for credentials, click **Import**, then **Save changes**.
3. Open **Settings › Secrets**, click **Add secret**, name it in **Secret name** and type the value in **Secret value**. There is no scope picker: it is stored in this workspace.
4. Run a workflow that reads an unset `{{env.NAME}}` or `{{secrets.NAME}}`: the dialog names each one, says nothing was sent, and offers **Add secret**, **Set value** or **Edit** the environment.

![Settings Environments with the active workspace's environments card](https://apiweave.app/media/screens/secrets-environments-page.webp)

![The Import variables preview with New and Changed rows and the per-row Secret toggle](https://apiweave.app/media/docs/secrets-import-preview.webp)

![The Add workspace secret dialog with its Secret name and Secret value fields](https://apiweave.app/media/screens/secrets-add-secret.webp)

![The Missing environment variables and secrets dialog naming the unset secret and the step that reads it](https://apiweave.app/media/screens/secrets-missing-inputs.webp)

The Import variables image uses a sample `.env` file. Environments inherit from a base environment; secrets resolve environment first, then workspace. See [Environments and Secrets](docs/features/environments-and-secrets.md#import-and-export-variables).

<a name="api-and-ui-tests-in-one-run"></a>

## Record a browser flow

A **browser step** is one action in a real Chrome, Edge, Playwright Chromium or Playwright Firefox. Record the flow by using the page, and each action becomes a node beside your requests.

### Record a flow

1. Pick the environment for your site, click **Record** (red dot) and confirm the start address in **Record browser steps**.
2. Sign in with your test account. A password that matches a stored secret becomes `{{secrets.NAME}}`; the page shows dots, not the value.
3. Click and type through the flow. The toolbar reads **Recording — N steps**; each action arrives on the canvas, and a check is added after every click or key press that changed the page.
4. Press **Stop**, then **Run**. Expand a step, or open **Full result**, to see the page address, the accessibility tree and a screenshot with password fields painted over.

![Recording browser steps: each click and typed value lands in the Recording frame on the canvas](https://apiweave.app/media/docs/browser-record-loop.webp)

![A recorded password step showing the needs secret badge and its Save as secret action](https://apiweave.app/media/screens/browser-needs-secret.webp)

A password that matches no secret gets a **needs secret** badge and a **Save as secret** button instead, and the typed value is discarded.

### Fix one step

1. Right-click the failing step and choose **Re-pick element**, **Re-record from here** or **Record after this step**.
2. Confirm the replay. APIWeave runs the steps before it with the selected environment and its secrets in a visible window.
3. Pick the element in the browser (picking does not click it), or record the replacement; **Undo** takes either change back.

![Re-pick element replaying the earlier steps, then picking the renamed button in the live browser window](https://apiweave.app/media/docs/browser-repick-loop.webp)

![Re-record from here replaying the earlier steps, then recording the changed actions into a Re-recorded frame](https://apiweave.app/media/docs/browser-rerecord-loop.webp)

The re-pick and re-record images show a storefront rename, **Add to cart** to **Add to bag**. The evidence image comes from a demo run with a deliberate double discount: the **Cart total** check expected €80.10, and the failed step keeps the page address, the expected and found values, the ARIA tree and a screenshot with password fields painted over.

![A failed step's evidence: expected €80.10, found €72.09, the page address and the screenshot](https://apiweave.app/media/screens/browser-evidence.webp)

Recording is a desktop-app feature. In CI, `--evidence-dir` writes each step's screenshot and ARIA snapshot. See [Browser Steps](docs/features/browser-steps.md#recording-steps) and [Known Limitations](docs/reference/known-limitations.md#browser-steps).

## Run, read and rerun

Runs are kept on this machine with per-node results, a waterfall and reports.

### Read a run

1. Click **Run**, or press `Ctrl+R`. The camera follows the active node; pan or zoom to take over, then click **Resume follow**.
2. Select a finished run in the **Runs** tab. Its results load onto the canvas and the run view shows the figures and the waterfall; clicking a row frames that node.
3. Read **Secrets used** for the scope that resolved each secret. Values are never shown.

![A selected run in the Runs tab, its waterfall beside the workflow canvas and All runs above it](https://apiweave.app/media/screens/runs-list-and-view.webp)

![Selecting a run, loading its results on the canvas and framing the node for its waterfall row](https://apiweave.app/media/docs/runs-select-on-canvas.webp)

![The run camera following the active node, then Resume follow handing control back after a manual pan](https://apiweave.app/media/docs/runs-camera-follow.webp)

[The Run View](docs/features/runs.md#the-run-view) covers the figures, the waterfall and the detail card.

### Watch a run

1. On a finished run, click **Watch**.
2. The run plays as a short video, slow enough to follow: what was sent, what came back, what was checked and what failed. Browser steps show the page moving.
3. Click **Save video** to share it in a ticket or a review. Watch it first: screenshots, paths and checked values can show private data.

[Watch a Run](docs/features/runs.md#watch-a-run) covers the controls and what a video never shows. A project run plays as one video too.

### Rerun only what failed

1. Fix the failing step.
2. Choose **Run options → Rerun failed branches**, or **Run from here** on a step.
3. The rerun appears at the top of the list marked **Rerun of** the source run, and reuses the upstream results and variables.

![Choosing Rerun failed branches once the API works again, and the new run marked as a rerun of the failed one](https://apiweave.app/media/docs/runs-rerun-failed.webp)

[Rerun Part of a Workflow](docs/features/runs.md#rerun-part-of-a-workflow) covers what is reused and what a masked value prevents.

### Run with data

1. Click **Run with data** (the spreadsheet icon beside **Run**) and pick a `.csv` or `.json` file.
2. Each row is an iteration: the toolbar shows **Iteration 2/3** while a row runs, and **Runs** keeps one entry per iteration.
3. The run ends with a summary of how many iterations passed.

![Run with data moving through the rows, with the toolbar reading Iteration 3/3](https://apiweave.app/media/docs/runs-data-iteration.webp)

[Data-Driven Runs](docs/features/data-driven-runs.md#run-with-data-in-the-app) covers CSV and JSON files and `{{data.<column>}}`.

### Run under load

1. Choose **Run options → Load run…**.
2. Set **Iterations** to `200`, **Concurrency** to `20`, and thresholds such as `p95<500` and `errors<1%`.
3. Click **Start load run**. When it ends, **Save report** writes the HTML report with the latency table.

![The Load run dialog with iterations, concurrency and latency thresholds](https://apiweave.app/media/screens/runs-load-dialog.webp)

[Load Runs](docs/features/load-runs.md#run-a-load-run-in-the-app) covers percentiles, error rate and thresholds.

### Export a report

1. On a finished run, open its `⋯` menu and choose **Export JUnit XML** or **Export HTML report**.
2. On a project page, open **Report** on the **Latest run** card for the same two formats.
3. Open the report: URLs keep their origin and path, and query strings and fragments are redacted.

![The saved HTML report with its per-step latency table and breached thresholds](https://apiweave.app/media/screens/runs-html-report.webp)

[Run reports](docs/features/visualization-and-debugging.md#5-run-reports-junit-and-html) details what each report contains.

## Checks that catch drift

Assertions cover status, shape and latency; snapshots and contract checks catch a response that quietly changed.

1. In an Assertion's **Rules** tab, add a rule with **Quick add**, or write one with a **Path** and an **Operator**.
2. Use `matchesSnapshot` to record a baseline and fail when the value changes; put timestamps and ids in **Ignore paths**.
3. When a change is intended, click **Accept snapshot #N** in the response view; it then records the new baseline and the rerun passes.
4. On an OpenAPI-imported node, set **Contract check** to **Warn** or **Fail** so the body is checked against its response schema.
5. Pin a **Swagger doc URL** on the environment and run **Refresh from OpenAPI spec**. When the endpoint moved in the spec, the node shows **Check the API**.

![A snapshot rule failing, Accept snapshot #2 recording the new baseline, and the rerun passing](https://apiweave.app/media/docs/checks-snapshot-accept.webp)

![A contract check listing schema violations under the response in the node output](https://apiweave.app/media/screens/checks-contract-violation.webp)

![Clicking Refresh from OpenAPI spec, then a warning sign on the node whose endpoint changed](https://apiweave.app/media/docs/checks-drift-refresh.webp)

Assertions are in [Assertion Node](docs/features/nodes/assertion.md#snapshots); contracts and drift in [Response contract checks](docs/features/nodes/http.md#response-contract-checks) and [Import](docs/features/import.md#the-check-the-api-warning).

## Connect your coding agents

One setting and one click connect the clients APIWeave knows; it writes the `apiweave` entry for you.

### Connect a client

1. Open **Settings › MCP server** and turn on **Enable local MCP server**.
2. Under **Connect your agents**, click **Connect** beside each client, or **Connect all**, then restart the agent. **Disconnect** removes the entry again.
3. The page shows each client as **Connected**, **Old entry**, **Not connected** or **Not found**. **Connect** changes only the `apiweave` entry and leaves comments and your other servers as they are.

![Settings MCP server with Connect your agents and the client connection states](https://apiweave.app/media/screens/agents-connect-clients.webp)

Each client runs a small stdio launcher, so an agent can start APIWeave hidden in the tray when a tool is needed; the launcher runs with your own `node`, so Node.js 20 or newer is required. For any other MCP client, copy the launcher path from **Settings › MCP server**, or use the direct HTTP config with the live address and token. See [Connect Your Agents](docs/features/mcp-integration.md#connect-your-agents).

<a name="or-launch-the-agent-inside-apiweave"></a>

### Launch an agent in the dock

1. Open a workflow, click **Set folder** and pick your API's source folder.
2. Click the agent button to launch the default agent in the dock beside the canvas.
3. Open **Agent options** (the arrow beside the agent name) for **Task for the agent (optional)**, another agent from the list, or **Open in my terminal**.
4. Watch the edit land on the canvas, then read the run in **Runs**.

![Agent options with the folder, the task field, the agent list and Open in my terminal](https://apiweave.app/media/screens/agents-launch-menu.webp)

[Launch an Agent](docs/features/coding-agents.md#launch-an-agent) covers folders, project launches and terminal launches.

### Approve a run that uses secrets

1. When an agent-started run would send a stored secret, APIWeave shows **Allow an agent to use your secrets?** naming the agent, the workflow, each secret and the destinations.
2. Choose **Allow once**, **Allow for this session**, **Never ask again** or **Deny**; no answer within two minutes fails the run before anything is sent.
3. Remembered answers are listed in the **Agent runs** card of **Settings › MCP server**, each with **Revoke**; **Skip secret approval for agent runs** is off by default.

![The Allow an agent to use your secrets? dialog naming the agent, workflow, secrets and destinations](https://apiweave.app/media/screens/agents-approval-dialog.webp)

The approval image is a composite: the native dialog's pixels over a page screenshot. The run was cancelled before it started, so no secret was sent. The rules are in the [security boundary](docs/features/mcp-integration.md#security-boundary).

### Fix or extend the roster

1. Open **Settings › Agents** and read each row's badge: **Ready**, **Not installed**, **Broken** or **Unsupported**.
2. Click **Refresh** after installing or fixing a CLI; the star (**Make default**) picks the agent the launch button starts.
3. Use **Add custom agent** for a CLI not in the roster, or **Edit** a built-in to change its command, arguments or prompt flag.

![Settings Agents with its roster and Ready and Not installed badges](https://apiweave.app/media/screens/agents-roster.webp)

Ten agents ship in the roster: Claude Code, Codex CLI, Gemini CLI, OpenCode, Cursor Agent, Aider, GitHub Copilot CLI, Qwen Code, Crush and Pi. See [Built-in Agents](docs/features/coding-agents.md#built-in-agents) for what each CLI can accept per launch.

<a name="what-else-your-agent-can-do"></a>

<details>
<summary>What else a connected agent can call</summary>

- Map a workspace: which workflows call which endpoints, and which variables, environments and secrets they use.
- Find the nodes that call an endpoint or use a secret, and patch a workflow under a revision guard.
- Rerun failed branches, read one node's stored request and response, and suggest assertions against a real response.
- Run a whole project in order, and call `browser_inspect` or `grpc_discover` before writing the next step.

</details>

<a name="built-for-trust"></a>

The bridge is off until you enable it, binds to `127.0.0.1` with a per-install token, and never returns a secret value; exports carry `{{secrets.NAME}}` references only.

## Test with one command: `/apiweave:e2e`

APIWeave publishes MCP prompts, and a client that supports them exposes each one as a slash command. The spelling is the client's own:

| Client | e2e prompt | author_assertions |
| --- | --- | --- |
| OpenCode | `/apiweave:e2e "what to test"` | `/apiweave:author_assertions` |
| Claude Code | `/mcp__apiweave__e2e "what to test"` | `/mcp__apiweave__author_assertions` |

OpenCode documents an MCP prompt command as `server:prompt`. Claude Code's menu shows a prompt as `server:prompt (MCP)`, but the runnable command is `mcp__server__prompt`; that was verified with the Claude Code CLI v2.1.346, which rejected `/apiweave:e2e` as an unknown command.

> [!IMPORTANT]
> **Quote the task.** OpenCode and Claude Code pass only the first word to the command otherwise.

OpenCode examples:

```text
/apiweave:e2e "signup, login and password reset"
/apiweave:e2e "orders API: create, list with filters, cancel, and the error cases"
/apiweave:e2e "the endpoints I changed on this branch"
/apiweave:e2e
```

In Claude Code:

```text
/mcp__apiweave__e2e "signup, login and password reset"
```

What happens next:

1. The agent finds the workspace that matches your repository and reuses existing workflows and conventions.
2. It reads your routes, handlers and OpenAPI spec, so it tests what the code promises.
3. It builds journeys with an assertion after every request, negative cases and unique data such as `{{uuid()}}`.
4. It clears the **static diagnosis** before any HTTP is sent, then runs against the environment you named.
5. It fixes the workflow when the workflow is wrong and reports the API bug, with evidence, when the API is wrong.

![The live agent dock running the e2e prompt, correcting an expected value and rerunning the workflow to 4/4 passed](https://apiweave.app/media/docs/agents-e2e-dock.webp)

A run that would send secrets waits for **Allow an agent to use your secrets?** — **Allow once**, **Allow for this session**, **Never ask again** or **Deny** — and may reach only the hosts the dialog lists. See [Approve a run that uses secrets](#approve-a-run-that-uses-secrets). Codex does not show MCP prompts; where a client has no prompt command, ask in plain words: "Use APIWeave to test the checkout flow end to end." See [MCP Integration](docs/features/mcp-integration.md#prompts) and the [security boundary](docs/features/mcp-integration.md#security-boundary).

## Organise into projects

A project is an ordered list of workflows run against one environment.

1. Select **Projects**, click **New project**, fill **Project name** and pick a **Project color**, then **Create**.
2. On the project's row, click the numbered-list icon (**Manage workflow order**), drag rows under **Execution order (drag to reorder)**, set each row's eye toggle and **Continue**/**Stop**, then **Save order**.
3. Choose **Open project**, pick the **Environment** and click **Run project**; the **Latest run** card links each workflow's run and **Report**, and **Watch** plays the whole run as one video.
4. Move an existing workflow in with **Move to project…** from its ⋯ menu or sidebar row menu, and **No project** to detach it.
5. Export the project as an `.aweproject` bundle from the row's **Export project** (or **Export…**), and import one with **Import → Project (.aweproject)** and **Validate**.
6. Drag projects and workflows in the sidebar, or use **Move up** and **Move down**, to keep them in your own order.

![The project page with its Environment, Run project, Latest run and Workflows cards](https://apiweave.app/media/screens/projects-page.webp)

![Manage workflows: dragging a row to reorder it, setting Continue or Stop, then saving the order](https://apiweave.app/media/docs/projects-manage-order.webp)

![Choosing Move to project on a workflow and picking its destination project](https://apiweave.app/media/docs/projects-move.webp)

![The workspace switcher with its workspaces, branches and New workspace](https://apiweave.app/media/screens/organize-workspace-switcher.webp)

A workspace holds every project, workflow, environment and secret. Create one from the switcher with **New workspace**, open an existing one with **Open from git…**, and relocate work with **Move to workspace…** on a row. See [Projects](docs/features/projects.md#running-a-project) and [Workspaces](docs/features/workspaces.md#move-a-workflow-or-a-project).

## Import what you already have

1. On the canvas, click **Import** and keep the **OpenAPI** tab.
2. Paste a document into **Or paste OpenAPI spec**, or upload a `.json`, `.yaml` or `.yml` file.
3. Leave **Sanitize secrets** on, then click **Add to nodes**; the dialog reports how many requests it saved.
4. Open **Add nodes**, filter to the endpoint you want, and click or drag its template. It arrives with its method, path, parameters, example body and OpenAPI metadata, so contract checks apply.
5. From the sidebar, **Import → OpenAPI** opens a dialog with **Preview**, a base URL, tags and the **Add schema assertions** toggle; that group lasts for this session.

![Import to add nodes on the OpenAPI tab, adding the spec's requests to Add nodes](https://apiweave.app/media/docs/import-openapi-add-to-nodes.webp)

### Bring a Postman collection across

1. Open **Projects**, click **Import → Postman**.
2. Pick the **Postman collection (v2.1)** and, if you have one, the **Postman environment (optional)**.
3. Click **Preview**, check the workflows and **Secrets to create**, then choose **Create new project** and fill **Project name**, or **Import to existing project** and pick a **Target project**, and click **Import as new project** or **Import to project**.
4. Create each listed secret in the workspace; no credential value is imported.

![The Postman import preview listing the workflows, request counts and Secrets to create](https://apiweave.app/media/screens/organize-postman-preview.webp)

The Postman image uses a sample two-folder collection; it is an input file, not a downloaded collection. [Import](docs/features/import.md#import-to-add-nodes) covers HAR, cURL and WSDL; [Migrate from Postman](docs/guides/migrating-from-postman.md#import-in-the-app) maps each part of a collection.

## Keep tests in git

A tracked workspace is written as a tree of JSON files, one per project, workflow, environment and preset.

1. Open **Settings › Workspace → Version history (git)** and click **Track this workspace**; the first commit holds the whole workspace.
2. Leave **Commit automatically** on, or turn it off and use **Sync now** to review the commit dialog.
3. Choose an **Account** and a **Repository**, optionally **Choose branch…**, then **Connect to remote**.
4. When both machines changed the same field, the status reads **Merge needed**: open **Review merge**, settle each conflict and choose **Finish merge**.
5. From the sidebar footer, **Add GitHub account** opens the device flow; **Sign in in the browser** finishes it.

![Version history in git with a connected remote and its branch](https://apiweave.app/media/screens/git-version-history.webp)

![The merge view resolving a conflicting field with Yours, Result and Remote columns](https://apiweave.app/media/docs/git-merge-resolve.webp)

![The Add GitHub account dialog showing a simulated one-time device code](https://apiweave.app/media/docs/git-sign-in-code.webp)

![The sidebar sync status reading Merge needed after both sides changed](https://apiweave.app/media/screens/git-sync-status.webp)

### Work on branches

1. Click the workspace button above the sidebar list, or press `Ctrl+Shift+B`, to switch workspace or branch, or to start a **New branch**.
2. On a branch, **Review and merge** lists what it changes and how its workflows last ran, then merges it into the main branch. A merged or unwanted branch can be deleted.
3. Under **Version history (git) → Code folder**, choose your code's folder. APIWeave then says when your code and your tests are on different branches, and offers to follow.
4. An agent connected over MCP can open and merge branches, and delete merged ones, when you ask it to.

[Choose and switch branches](docs/guides/git-workflows.md#choose-and-switch-branches), [Review and merge a branch](docs/guides/git-workflows.md#review-and-merge-a-branch) and [Follow your code](docs/guides/git-workflows.md#follow-your-code) have the details.

A new workspace can create and connect its repository in the same step: turn on **Sync with GitHub or GitLab** while creating it. Secret values never enter a repository, only `{{secrets.NAME}}` references. See [Keep Tests in a Git Repository](docs/guides/git-workflows.md#track-a-workspace).

The git images show a simulation: a placeholder remote rewritten to a local repository, a two-way merge with one conflicting field, and a device code shown as `DEMO-CODE`. No account is signed in.

## Run in CI

`apiweave run` is plain Node: no Electron, no window, no data folder. It reads a workspace repository, a workflow export or an `.aweproject` bundle.

1. Install the CLI from the release tarball with `npm install -g ./apiweave-cli.tgz` on Node.js 22.12+.
2. Point it at a workspace repository, a workflow export or an `.aweproject` bundle: `apiweave run ./tests --env Staging`, with `--project` or `--workflow` to narrow it.
3. Add `--reporter cli,junit,html` for reports, and `--evidence-dir` to keep each browser step's screenshot and ARIA snapshot.
4. Gate the build with `--contract fail` or `--threshold "p95<500"`; use `--update-snapshots` only when a response change is intended.
5. Supply a secret only when a workflow references one, as `APIWEAVE_SECRET_<NAME>` in the job environment; the CLI exits `2` and names any missing secret or unset environment variable, sending nothing.

![The apiweave run command passing its steps in a terminal, writing JUnit XML and exiting 0](https://apiweave.app/media/docs/ci-loop.webp)

```bash
curl -fsSL -o apiweave-cli.tgz \
  https://github.com/Kaysharp42/apiweave/releases/latest/download/apiweave-cli.tgz
npm install -g ./apiweave-cli.tgz            # Node.js 22.12+

# Run the tests and save both reports. The example workspace is offline and needs no secrets.
apiweave run ./tests --env Staging --reporter cli,junit,html \
  --reporter-junit-export reports/apiweave-report.xml \
  --reporter-html-export reports/apiweave-report.html

# browser steps: pick the browser and keep each step's screenshot and ARIA snapshot
apiweave run ./tests --env Dev --browser chrome --evidence-dir reports/evidence
```

[![The apiweave run terminal output followed by the HTML report](https://apiweave.app/media/posters/ci-run-terminal.webp)](https://apiweave.app/media/video/ci-run-terminal.mp4)

Browser steps run on Chrome, Edge or Playwright's Chromium by default, and on Playwright's Firefox with `--browser firefox`. A pull request in your code repository can [run the tests from the branch of the same name](docs/guides/ci.md#test-a-code-pull-request-with-the-matching-tests-branch).

The example run has eight tests, all of which pass, and exits `0`; the JUnit and HTML reports show 8 passed. Exit code `1` means a test failed or a load threshold was breached, and `2` means a usage or configuration error. See [Run Tests in CI](docs/guides/ci.md#install-the-cli), with a GitHub Actions job and a GitLab CI job.

## The app around the canvas

1. Open **Settings › Appearance** and pick one of eight tiles; **Follow system** follows your OS and repaints before the first frame.
2. Open **Settings › Network** to set **Proxy URL** and **Bypass the proxy for**, add a CA with **Add CA certificate (PEM)…**, or add one with **Add client certificate**, then **Save**.
3. Leave **Settings › Updates** on **Notify me**, or use **Check for updates** and the banner's **Download update** / **Restart now**. After an update, **What's new** lists what changed.
4. Turn on **Keep running in the tray** and **Open at login** under **Settings › Background**, so agents reach the MCP server while the window is closed.
5. The version button in the sidebar footer opens **About APIWeave**, with **Copy diagnostics** and **Reveal** for the data folder.
6. **Settings › Storage** sets how long runs, screenshots, backups and logs are kept, and shows the space they take. By default each workflow keeps its newest 100 runs.
7. Under **Settings › Web interface**, turn on **Enable the web interface** and click **Open in browser** to use the whole app in your own browser, on this computer only. After that, type `apiweave.localhost` there.

![Settings Appearance with its eight theme tiles and Dark selected](https://apiweave.app/media/screens/app-theme-gallery.webp)

![Cycling the app from Dark to Light to Catppuccin Mocha](https://apiweave.app/media/docs/app-theme-cycle.webp)

![Settings Network with a proxy and a client certificate configured](https://apiweave.app/media/screens/app-network.webp)

![Settings Updates with the installed version and the update behaviour switch](https://apiweave.app/media/screens/app-updates.webp)

![About APIWeave showing the version, platform and the Data folder actions](https://apiweave.app/media/screens/app-about.webp)

### Learn in the app

1. Click **Tutorials** in the sidebar footer, or **Start tutorial** / **Continue tutorial** on the empty state.
2. Use **Search lessons…** to find a topic, then open a lesson.
3. Choose **Mark complete** at the end; the header count updates, and **Mark not complete** reverses it.
4. Choose **Follow along**, then **Previous**/**Next** in the companion beside the canvas; **Full lesson** returns to the article.

![Searching the Tutorials library, opening a lesson and using its follow-along companion beside the canvas](https://apiweave.app/media/docs/tutorials-read-lesson.webp)

Shortcuts and Settings pages are mapped in [Tour of the App](docs/features/app-tour.md#the-command-palette); themes in [Appearance](docs/features/appearance.md#the-theme-gallery); storage in [Storage settings](docs/features/app-tour.md#storage-settings); the browser in [Web Interface](docs/features/web-interface.md#turn-it-on); tutorials in [In-App Tutorials](docs/features/tutorials.md#open-the-tutorials); network in [Network](docs/features/network.md#proxy); updates in [Releases and the Update Channel](docs/reference/release-and-updates.md#how-an-installed-client-learns-about-a-release).

<a name="everything-else-in-the-box"></a>

Scripting, presets, data-driven runs, load runs, network settings and the tutorial library each have a walkthrough above; the hub below indexes the rest.

## Documentation

- **[Documentation Hub](docs/README.md)**: start here.
- **[Tour of the App](docs/features/app-tour.md)**: where everything lives, and every Settings page.
- **[Node Reference](docs/features/nodes/README.md)**: every node kind and its fields.
- **[Compatibility](docs/reference/compatibility.md)**: what 1.x keeps stable for MCP tools, repositories, bundles and the CLI.
- **[Known Limitations](docs/reference/known-limitations.md)** and **[Releases and Updates](docs/reference/release-and-updates.md)**.

## Build from source

```bash
git clone https://github.com/Kaysharp42/apiweave.git
cd apiweave
./scripts/setup.sh          # Windows: .\scripts\setup.ps1
cd app && npm run dev       # development app, with its own data in app/.dev-profile
```

Source builds need Node.js 22.12+. On Linux, `node-pty` compiles a native addon, so you also need `make`, `python3` and a C++ compiler. Build an installer with `scripts/desktop.sh release` (or `scripts/desktop.ps1 release` on Windows). See [Architecture](docs/reference/architecture.md) for the moving parts.

```text
app/
  src/       React renderer: canvas, contexts, components
  electron/  Electron main process, preload worlds, PTY host
  core/      IPC handlers, repositories, runner, services, MCP bridge, CLI
  shared/    Cross-process TypeScript contracts and Zod schemas
scripts/     setup / start / build (Linux, macOS, Windows)
docs/        User-facing documentation
```

## Contributing

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, branching, commit style and the pull-request flow, and [AGENTS.md](AGENTS.md) for the developer guide. What's next is in [ROADMAP.md](ROADMAP.md); what has shipped is in [CHANGELOG.md](CHANGELOG.md).

## License

[MIT](LICENSE)
