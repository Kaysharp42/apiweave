# Runs and Run History

*How to run and cancel a workflow, read what each run did in the canvas's right panel, rerun only the steps that failed, export a run as a report, and manage the history APIWeave keeps on this machine.*

## Prerequisites

- A workflow that runs on its own. See [The Canvas](canvas.md).
- For reports and reruns, at least one finished run of that workflow.

## Table of Contents

- [Run and Cancel](#run-and-cancel)
- [Home: Every Workflow's Latest Runs](#home-every-workflows-latest-runs)
- [Open the Runs Tab](#open-the-runs-tab)
- [Watch a Run](#watch-a-run)
- [The Run List](#the-run-list)
- [The Run View](#the-run-view)
- [Rerun Part of a Workflow](#rerun-part-of-a-workflow)
- [Run Reports](#run-reports)
- [Retention](#retention)
- [Agent Runs and Project Runs](#agent-runs-and-project-runs)
- [Worked Example: Fix a Failed Assertion and Rerun](#worked-example-fix-a-failed-assertion-and-rerun)
- [Troubleshooting](#troubleshooting)
- [Related](#related)

## Run and Cancel

Click **Run** in the canvas toolbar, or press **Ctrl+R** or **F5**. The toolbar's **Environment** picker chooses the environment the run reads; it is optional when the workflow reads no `{{env.*}}` or `{{secrets.*}}` values.

A run executes the whole graph from the Start node. Nodes light up in execution order: running, then passed or failed, with a retrying step shown as a warning. A step outside the path that ran is skipped.

If no step is connected to Start, **Run** asks before it starts anything: **Nothing will be sent**. It names the steps, offers **Connect it** when there is one clear place, **Show step** otherwise, and **Run anyway**. If only some steps are not connected, the run starts, a notice says so, and the status bar begins with **1 step not connected**, in the warning colour.

While a run is in flight the **Run** button becomes **Cancel**. Clicking it asks the scheduler to stop the run; a queued run is removed and a running one is aborted. A data-driven run stops the iteration in flight and every iteration after it.

The floating status bar at the bottom centre of the canvas reports the active tab's run:

| Status bar text | Meaning |
|---|---|
| `Running…` | The workflow's run is on screen and still going. |
| `Last run passed · 1.2s` | The last run completed; the figure is its duration. |
| `Last run failed · 840ms` | The last run ended with a failure. |
| `Last run cancelled · 3.1s` | The last run was cancelled. |
| `Last run interrupted · 12s` | The app closed or restarted before the run finished. |

The bar is display-only. A save state follows the run state while the canvas is in front; on a page route the bar shows the run alone.

## Home: Every Workflow's Latest Runs

**Home** is the first row of the sidebar, and where a workspace opens. It shows what ran in the workspace and what is failing, without opening a canvas.

The title is a sentence about the workspace, such as "1 workflow is failing on staging" or "All 12 workflows passed their last run", with the failing workflows named under it. Below it, each project is a row with its workflows under it, and workflows outside any project are grouped under **Not in a project**. Projects and workflows come latest run first.

Both Home tables show up to 10 rows per page, fewer in a short window. Project headings count as rows. Use the arrows below the table to move between pages. Search and filters cover all pages. Expanded workflow details can scroll.

Each row has a strip of its recent runs, the newest at the right edge. Every strip ends in the same column, so the newest runs line up down the page. Each mark has its own shape, so none is told apart by colour alone:

| Mark | Meaning |
|---|---|
| Green bar | The run passed. Its height is the time it took; amber when it belongs to a slowdown |
| Red cross | The run failed |
| Amber ring | The run is running |
| Clock | The run is queued |
| Slashed circle | The run was cancelled |
| Triangle | The run was interrupted, for example by the app closing |
| Dash | A project run stopped before it reached this workflow |

A data-driven or load run is one mark, failed if any iteration failed. A project's strip shows its project runs. The **Status** column gives the last run's result in words, in the result's colour (green **Passed**, red for a failure, amber while running or slower): the failure message, **Running**, **Not reached at …**, or for a project **Stopped at Create order**. On a wide window a workflow's Status also shows the share of its last runs that passed, as a percentage chip: green from 95%, amber from 80%, red below. It leaves out cancelled, interrupted and unfinished runs, and appears once two runs have passed or failed. Text cut short anywhere on Home shows in full when you point at it.

### Pace

Each workflow also has a **Usual** time: the median of its passing runs over the last 7 days, in the same environment, once it has at least 3. The **Change** column says what moved: **+490ms slower since 7:11 AM** (amber) when the last 5 passes take at least 1.3 times the usual and at least 50 ms longer, **Failing since …**, or **Flaky** when it flipped between pass and fail 3 or more times in its last 30 runs.

A project opens on its own when one of its workflows, or its last project run, failed or got slower; the others stay closed until you open them. A closed project whose workflows pass but flip between pass and fail says so: **Passing · 1 flaky**. **All**, **Failing** and **Slower** filter the list, **Sort** orders it by latest run, name, slowest change or failing first, and the search field (press <kbd>/</kbd>) finds workflows and projects by name. Home remembers the filter and sort for each workspace.

### Open a Workflow

Click a workflow to open it in place:

- **Run chart**: its last 30 runs by the time they took, with a ◆ between two runs where the workflow was edited, and who edited it (**You** or an agent's name).
- **Recent runs**, newest first: when each ran, who started it (**You**, an agent's name, **Project run**, or **Called by a workflow**), the environment, the time taken, the failure, and a bar per step showing where the time went.
- **The chosen run**: its full failure message, and its steps as a waterfall, each passed step with its usual time beside it.

Click a run in the chart or the list to choose it. A failed run offers:

- **Rerun failed steps** reruns it from the failed step in the environment it ran in (or with no environment, if it ran with none), keeping the earlier steps' results. Like the canvas, it checks for missing values first.
- **Compare with last pass** lists each node added, removed or changed since the version the last passing run used, with the settings that changed and who edited it since. A version a run used is always kept; other versions only every few minutes, and old ones are pruned. So it says when it compares the closest kept version instead, and when the workflow was not edited at all, so the cause lies outside it: the environment, a secret or the API. To go back to that version, use **Version history** on the canvas.
- **Hand to** *agent* launches your default agent on the workflow with the run and its failure as its task, in the agent panel. Before you have chosen a folder for agents, it reads **Hand to an agent…** and asks for one first.

**Open on canvas** opens the workflow with its **Runs** tab on that run. Clicking a mark on a strip does the same.

| Key | Action |
|---|---|
| <kbd>↑</kbd> / <kbd>↓</kbd> | Choose the newer or older run in the list |
| <kbd>←</kbd> / <kbd>→</kbd>, <kbd>Home</kbd> / <kbd>End</kbd> | Choose the older or newer run, or the oldest or newest, on the chart |
| <kbd>Enter</kbd> or <kbd>O</kbd> | Open the chosen run on the canvas |
| <kbd>R</kbd> | Rerun a failed run's failed steps |
| <kbd>/</kbd> | Search Home; <kbd>Esc</kbd> clears it |

### By API Call

The **By API call** tab groups the same runs by the request they make instead of by workflow. An API call is the method and path from the node's OpenAPI operation, or else from its URL with the host and base variable removed and other variables kept as `{name}`, so `DELETE {{env.BASE_URL}}/users/{{id}}` is `DELETE /users/{id}`. Calls to it from different workflows count together.

Each row lists the workflows that call it (click one to open it), the median response time per 3 hours over the last 7 days, its **Usual** and **Recent** time with the same **slower** rule as workflows, and how many calls ran and failed. Under **All environments**, the times come from one environment, named under the line; the call counts cover all of them. Timings follow the workflows as they are now: when a node's URL changes, its earlier timings count under the new one.

On a row that got slower, **Add a check** opens a dialog with a limit for the call. The proposed limit is the point at which Home itself calls a call slower, the later of 1.3× its usual time and 50 ms over it, rounded up to the next 10 ms. **Add check** adds an assertion to each ticked workflow that checks the response time is at most that limit after each request that makes the call, and the next run fails if the call stays slower. It is not added after a request whose next step reads the previous result, after a step that joins branches, or where any step uses a list of earlier results (`{{prev[...]}}`); the dialog says so and points to the canvas. Where the request already has one assertion with rules and no fail branch, the rule is added to that assertion; otherwise a new assertion is placed between the request and its next steps. The dialog then says what happened in each workflow, keeping the names it opened with while Home refreshes.

### Environment and Live Updates

The **Environment** picker starts on the environment with the most runs in the last 7 days; choose **All environments** to see every run. Home refreshes on its own as runs start and finish, wherever they were started, including runs an agent starts and runs already going when you open Home. If a refresh fails, Home keeps the runs it has and says they may be out of date, with **Try again**.

Runs recorded before this version show no "started by".

## Open the Runs Tab

The right panel beside the canvas has three tabs: **Variables**, **Functions** and **Runs**. Open the panel and choose a tab in its header. To land directly on **Runs**:

- Click **Runs** in the canvas toolbar.
- Press **Ctrl+K** and choose **Show runs** in the command palette.
- Click **Show panel** at the bottom right of the canvas when the panel is collapsed. Its tooltip reads "Show side panel (Variables, Functions, Runs)".

Selecting a run in the list loads its node results back onto the canvas and opens that run's view in the panel. Selecting a run while another run is live on the canvas keeps the live run on the canvas: the panel says the run is shown there only. After the live run ends, select the run again to load it.

![Selecting a run, loading its results on the canvas and framing the node for its waterfall row](https://apiweave.app/media/docs/runs-select-on-canvas.webp)

## The Run List

The list is newest first and loads 20 runs at a time. **Load more** fetches the next page.

Each row shows the run's status, how long ago it ran, its duration, and its outcome. The row also carries:

- **On canvas** when the run's results are the ones loaded on the canvas.
- **Rerun of** followed by the first characters of the run it reused, when the run is a rerun.
- **Iteration 3/10** when the run is one iteration of a data-driven or load run.
- The number of failed nodes when the run failed.

A failed run with failed nodes has a rerun icon: **Rerun failed branches**. Every finished row has a `⋯` menu with:

- **Watch**, which plays the run as a video. See [Watch a Run](#watch-a-run).
- **Export JUnit XML**
- **Export HTML report**
- **Delete run…**, confirmed before the run and its results are removed.

**Clear history** sits above the list. It deletes the finished runs in the list; runs still pending or running are left alone, and so are runs made on another branch of a [git-tracked workspace](workspaces.md#open-a-workspace-from-git), which the list does not show. Runs made before version history was turned on show on every branch and belong to the main one: **Clear history** deletes them only while the main branch is open. Neither a delete nor a clear can be undone. With no runs yet, the list says **No runs yet**.

## The Run View

Selecting a row opens the run view in the same panel. **All runs** returns to the list.

![A selected run in the Runs tab, its waterfall beside the workflow canvas and All runs above it](https://apiweave.app/media/screens/runs-list-and-view.webp)

The header shows the run's status, when it ran, its duration and any iteration or rerun marker. It has the same actions as a row: **Watch**, **Rerun failed branches** on a failed run, and the `⋯` menu for the reports and **Delete run…**.

Below the header:

- A **figure strip** with **Duration**, **Nodes**, **Failed** and **Secrets**.
- **Secrets used**, when the run referenced any secret: one badge per name, marked with the scope that resolved it, or **missing**. The value itself is never shown.
- A **Waterfall**: one row per executed node. A bar is placed by the node's start time relative to the run and sized by its duration. Passed is green, failed is red, running is amber, skipped is grey. Parallel branches overlap.
- A detail card for the selected node: duration, start and finish times, HTTP status code when there is one, the error message, and the secrets that node referenced.

Click a waterfall row to open its detail card and frame that node on the canvas. Click it again to clear the selection.

A live run with no results yet shows **Waiting for the first node to finish…** until it has a result to report. A finished run with no node results shows **No execution data**.

## Watch a Run

**Watch** plays a finished run as a short video, slowed to a speed you can follow: what was sent, what came back, what was checked and what failed. Use it to review a test, or to show someone what it covers. It is in the run view's header and in a row's `⋯` menu.

[![A passed checkout run: the pointer clicking Add to basket in the shop's page](https://apiweave.app/media/posters/run-video-checkout-passed.webp)](https://apiweave.app/media/video/run-video-checkout-passed.mp4)

[![A failed refund run: the last card with the counts and the page the step failed on](https://apiweave.app/media/posters/run-video-refund-failed.webp)](https://apiweave.app/media/video/run-video-refund-failed.mp4)

Both examples were made on a made-up shop. Click a picture to play its video.

- **The first card** gives the result at once: passed or failed, how many steps passed, failed and did not run, the environment, the date and how long the run took.
- **A strip under the title** has one piece for each step. It fills in green or red as the steps play, so you see how far the video is and where it failed.
- **An API step** is one card: the method, path and host, the status code with its name, and how long the answer took. A bar compares that time with the slowest request of the run. The card says when a request was sent more than once, and names the values the step saved for later steps. Its checks appear beside it one by one, counted, and a failed check shows the expected and the received value. A step that checks nothing says so.
- **A browser step** plays in a browser window with the page's address, without what follows `?`. The page moves as the step works. A pointer travels from where the last step left it to where this one clicks or types, and the element it acts on is outlined. The step ends on its screenshot. A step that takes longer than about five seconds is sped up. Without moving pictures it shows the screenshot, and when that is no longer kept either, the video says so.
- **A called workflow** plays its own steps when its run is still in history.
- **The last card** counts the steps that passed, failed and did not run, the checks that passed, and the time from start to end. It says what failed and why, lists the steps that did not run, and names the slowest step. When a browser step failed, it shows the page that step ended on.

The step's real duration is written in its caption; the time it stays on screen is for reading. Quick browser steps that check nothing, such as a key press, stay for little more than a second; checks and failures stay longer. Every step that ran is played, however long the run is, so the video of a run with many steps lasts minutes: play it at **2×** or **4×** to go through it faster.

Press **Space** to pause, **←** and **→** to move by step, or drag the slider, where red marks are failed steps. **Show on canvas** closes the video and opens the run with the current step in view.

When a check failed on what an earlier step got back, a link under the video, **Go to the step it read**, names that step. It pauses the video on that step, with its answer on screen. It works inside a called workflow too. There is no link when the check read a variable, when several requests lead to the check, or when the request before it did not run.

**Save video** makes a file of the video at normal speed: a 1920×1080 MP4 without sound, or WebM on a computer that cannot make MP4. The file is named after the workflow and the day it ran, such as `checkout-2026-12-24.mp4`. A video looks the same in every theme, and has `APIWeave` in its corner. **Cancel saving** or closing the player stops it. Watch the video before you share it: page screenshots, paths and checked values can show private data.

The video is drawn from the stored run each time, so any run in history can be watched. Only the moving pictures of browser steps take extra space. They are kept for each workflow's last run and last passing run, up to 50 MB a run, and you can turn them off in [Settings › Storage](app-tour.md#storage-settings). Older runs show screenshots. Load runs, for-each calls and runs from `apiweave run` have no moving pictures. It uses the version of the workflow that ran. When that version is no longer kept, the video cannot list the steps that did not run or some expected values.

The video never shows bodies, headers or query strings. It does show request paths and hosts, page addresses, the names of saved values, checked values, error messages and page screenshots. A checked value is hidden when its name or content looks like a secret.

Secrets are painted over in screenshots, but moving pictures cannot be painted over. So a step keeps none when it types a secret, or when a secret is on the page before or after it. **A secret that appears and disappears within one step can still be in the video.** So can one that the check cannot find, such as a secret in an image: see [what a screenshot covers](../reference/known-limitations.md#browser-steps).

A load run's iterations have no video. To watch every workflow of a project run in one video, see [Watch a Project Run](projects.md#watch-a-project-run).

## Rerun Part of a Workflow

After a step fails, fix it and rerun only that part. Steps upstream are not sent again: the rerun reuses the results and variables an earlier run stored for them.

### Where to start a rerun

- **Rerun failed branches**: open **Run options** (the arrow beside **Run**) and choose **Rerun failed branches**. It reruns every step the source run failed, and everything downstream of them. The item is disabled with "No failed run to rerun." when there is no failed run.
- **Run from <step>**: the same **Run options** menu lists each failed step of the latest failed run. Choosing one runs that step and everything downstream of it.
- **Run from here**: a step's own menu, opened by its `⋯` button or by right-clicking it, runs that step and everything downstream of it. It reuses the workflow's latest run.
- The failed run's icon in the **Runs** tab, or **Rerun failed branches** in the run view, reruns that run's failed branches without opening the toolbar menu.

![Choosing Rerun failed branches once the API works again, and the new run marked as a rerun of the failed one](https://apiweave.app/media/docs/runs-rerun-failed.webp)

The source run must have finished. A rerun starts at a step, not at Start or End.

### What runs, and what is reused

- The entry steps and everything downstream of them run.
- Every step outside that set keeps its result from the source run, so `{{prev...}}` and `{{<nodeId>...}}` read what they read then.
- The source run's variables are the starting variables. A variable the current workflow defines is left to that definition unless a node outside the rerun's scope set it. Variables passed with the run override both.
- A **Merge** in the rerun joins branches it does not rerun with their stored results. A branch that did not pass counts as failed, so **Rerun failed branches** is the way to retry it.
- `{{secrets.*}}` and `{{env.*}}` resolve fresh, as in any run.

A rerun that reaches a browser step replays the browser chain from its first step, because a page cannot be reused from the source run.

A rerun is an ordinary row in the **Runs** tab, marked **Rerun of** the run it reused. Its results are only the steps it ran, and the canvas shows those.

### What cannot be reused

Run history never stores a secret. A secret's value, and any variable whose name or value looks like a credential, is stored as `<SECRET>`. Response bodies over 1 MiB are stored cut short. A rerun never sends either:

- A rerun that reads a masked variable the steps it runs do not set themselves is refused before it starts, naming the variable: `Cannot rerun: {{variables.authToken}} is stored masked in run …`. Rerun from the step that sets it, or run the whole workflow.
- A step that reads a stored result that was masked or cut short fails with `Not rerun: {{login.body.token}} was masked in the source run…` before its request is sent.

## Run Reports

Export a finished run's report from either `⋯` menu: the run view's header or the run's row in the **Runs** tab.

- **Export JUnit XML** writes one XML file for CI dashboards.
- **Export HTML report** writes one self-contained page to share.

On a project page, the same two reports are under **Report** on the **Latest run** card (or **Earlier run**, when a history row is selected): **JUnit XML** and **HTML report**. APIWeave asks where to save the file, and builds the report when you export it; nothing is kept on disk beforehand. What a report contains is covered in [Run reports](visualization-and-debugging.md#5-run-reports-junit-and-html).

In CI, `apiweave run --reporter junit,html` writes the same reports from the command line. See [Run Tests in CI](../guides/ci.md).

## Retention

Each workflow keeps its newest 100 runs by default. A data-driven run counts as one run however many iterations it has. A load run also counts as one; it prunes once when it starts and once when its last iteration has finished, not on every iteration. When a run of the workflow reaches a terminal status, older finished runs past that count are deleted with their results and screenshots. A pending or running run is never pruned.

Screenshots of passed steps are kept for the newest 10 runs of each workflow; a failed step keeps its screenshot as long as the run. You can change both limits, and also delete runs by age, in [Settings › Storage](app-tour.md#storage-settings).

A project keeps its newest 50 finished project runs. The workflows' own runs follow each workflow's run limits, so an old project run can point at a workflow run that has already been pruned.

Run history stays on this machine. Git sync never commits it.

An HTTP step keeps [what it sent](nodes/http.md#what-a-run-keeps-of-a-request) as well as what came back, so large request bodies make the history larger. Keeping fewer runs in **Settings › Storage** makes it smaller.

## Agent Runs and Project Runs

An agent's run started over MCP is an ordinary run: it appears in the workflow's **Runs** list and, while it is live, the canvas narrates it like a run started from the toolbar. Connected agents can read run history but cannot delete it.

A project run is grouped on its project page, not in a workflow's **Runs** tab. **Run project** starts it, the **Latest run** card lists each workflow with its status and duration, and **Open run** opens that workflow's canvas with its **Runs** tab on that workflow run. The card also lists the project's earlier runs under **Run history**; choosing one shows it as **Earlier run**. Reports for the project run are under **Report** on the card.

A project run started by a schedule says **Schedule** or **Project run · schedule** where the app says who started it. See [Run on a schedule](projects.md#run-on-a-schedule).

## Worked Example: Fix a Failed Assertion and Rerun

1. Run a workflow whose Assertion node checks `status equals 200` against an endpoint that now answers 500. The run fails at the assertion, and the rest of that branch does not run.
2. Open the **Runs** tab from the toolbar. The failed run is the first row. Select it; its results load onto the canvas and the run view opens.
3. Find the Assertion node on the canvas and click its **Show settings here** chevron. Each rule shows **Passed**, **Failed** or **Skipped**; the failed row carries its message, path and operator, and the expected value it compared when the run's saved configuration is known.
4. Fix the cause. If the endpoint was changed, correct the expected value; if the request was wrong, fix the request.
5. Open **Run options** beside **Run** and choose **Rerun failed branches**. The rerun keeps the earlier steps' results, runs the assertion and what follows, and appears at the top of the list marked **Rerun of** the failed run.

## Troubleshooting

- **If a run is refused before it starts**, the "Missing environment variables and secrets" dialog names each value the run would read. Set the values in the environment or workspace, then run again.
- **If Run does nothing**, the workflow tab is still loading. Wait for it to finish hydrating, then run again.
- **If Rerun failed branches is disabled**, the menu says **No failed run to rerun.** Run the workflow first, or choose **Run from <step>** from the list of failed steps once a failed run exists.
- **If a rerun refuses with `Cannot rerun`**, a masked variable is needed. Rerun from the step that sets it, or run the whole workflow.
- **If a rerun step fails with `Not rerun`**, the stored result it reads was masked or cut short. Run the step that produces that value as part of the rerun.
- **If a rerun shows only some nodes lit**, that is expected: its results contain only the steps it ran. The rest came from the source run.
- **If exports are missing from a row's `⋯` menu**, the run has not finished. A pending or running run cannot be exported or deleted.
- **If the panel shows a run but the canvas shows another**, the canvas was following a live run. Read the notice above the run, then select the run again after the live run ends.

## Related

- [Visualization and Debugging](visualization-and-debugging.md): run reports, variable provenance, secret confidence and camera follow.
- [The Canvas](canvas.md): the canvas, node types and the run camera.
- [Data-Driven Runs](data-driven-runs.md): one run per row of a CSV or JSON file.
- [Load Runs](load-runs.md): many iterations at once, with latency percentiles.
- [Projects](projects.md): project runs and their cards.
- [Run Tests in CI](../guides/ci.md): `apiweave run` and its reports.
