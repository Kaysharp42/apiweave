# Runs and Run History

*How to run and cancel a workflow, read what each run did in the canvas's right panel, rerun only the steps that failed, export a run as a report, and manage the history APIWeave keeps on this machine.*

## Prerequisites

- A workflow that runs on its own. See [The Canvas](canvas.md).
- For reports and reruns, at least one finished run of that workflow.

## Table of Contents

- [Run and Cancel](#run-and-cancel)
- [Home: Every Workflow's Latest Runs](#home-every-workflows-latest-runs)
- [Open the Runs Tab](#open-the-runs-tab)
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

Each row has a strip of its recent runs, the newest at the right edge. Every strip ends in the same column, so the newest runs line up down the page:

| Mark | Meaning |
|---|---|
| Grey dot | The run passed |
| Red cross | The run failed |
| Ring | The run is running or queued (amber while running) |
| Dash | A project run stopped before it reached this workflow |

A data-driven or load run is one mark, failed if any iteration failed. A project's strip shows its project runs. The **Status** column gives the last run's result in words: the failure message, **Running**, **Not reached at …**, or for a project **Stopped at Create order**.

A project opens on its own when one of its workflows, or its last project run, failed; the others stay closed until you open them. Open a workflow to list its recent runs with when each ran, who started it (**You**, an agent's name, **Project run**, or **Called by a workflow**), the environment, how long it took and why it failed. Clicking a run, in that list or on the strip, opens the workflow on the canvas with its **Runs** tab on that run.

The **Environment** picker starts on the environment with the most runs in the last 7 days; choose **All environments** to see every run. Home refreshes on its own as runs start and finish, wherever they were started.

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

- **Export JUnit XML**
- **Export HTML report**
- **Delete run…**, confirmed before the run and its results are removed.

**Clear history** sits above the list. It deletes every finished run of this workflow; runs still pending or running are left alone. Neither a delete nor a clear can be undone. With no runs yet, the list says **No runs yet**.

## The Run View

Selecting a row opens the run view in the same panel. **All runs** returns to the list.

![A selected run in the Runs tab, its waterfall beside the workflow canvas and All runs above it](https://apiweave.app/media/screens/runs-list-and-view.webp)

The header shows the run's status, when it ran, its duration and any iteration or rerun marker. It has the same actions as a row: **Rerun failed branches** on a failed run, and the `⋯` menu for the reports and **Delete run…**.

Below the header:

- A **figure strip** with **Duration**, **Nodes**, **Failed** and **Secrets**.
- **Secrets used**, when the run referenced any secret: one badge per name, marked with the scope that resolved it, or **missing**. The value itself is never shown.
- A **Waterfall**: one row per executed node. A bar is placed by the node's start time relative to the run and sized by its duration. Passed is green, failed is red, running is amber, skipped is grey. Parallel branches overlap.
- A detail card for the selected node: duration, start and finish times, HTTP status code when there is one, the error message, and the secrets that node referenced.

Click a waterfall row to open its detail card and frame that node on the canvas. Click it again to clear the selection.

A live run with no results yet shows **Waiting for the first node to finish…** until it has a result to report. A finished run with no node results shows **No execution data**.

## Rerun Part of a Workflow

After a step fails, fix it and rerun only that part. Steps upstream are not sent again: the rerun reuses the results and variables an earlier run stored for them.

### Where to start a rerun

- **Rerun failed branches**: open **Run options** (the arrow beside **Run**) and choose **Rerun failed branches**. It reruns every step the source run failed, and everything downstream of them. The item is disabled with "No failed run to rerun." when there is no failed run.
- **Run from <step>**: the same **Run options** menu lists each failed step of the latest failed run. Choosing one runs that step and everything downstream of it.
- **Run from here**: a step's own menu, opened by its `⋯` button or by right-clicking it, runs that step and everything downstream of it. It reuses the workflow's latest run.
- The failed run's icon in the **Runs** tab, or **Rerun failed branches** in the run view, reruns that run's failed branches without opening the toolbar menu.

![Fixing one step, then Rerun failed branches and seeing the rerun marked Rerun of the failed run](https://apiweave.app/media/docs/runs-rerun-failed.webp)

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

Each workflow keeps its newest 100 runs. A data-driven run counts as one run however many iterations it has. When a run of the workflow reaches a terminal status, older finished runs past that count are deleted with their results and stored response bodies. A pending or running run is never pruned.

A project keeps its newest 50 finished project runs. The workflows' own runs follow each workflow's 100-run limit, so an old project run can point at a workflow run that has already been pruned.

Run history stays on this machine. Git sync never commits it.

## Agent Runs and Project Runs

An agent's run started over MCP is an ordinary run: it appears in the workflow's **Runs** list and, while it is live, the canvas narrates it like a run started from the toolbar. Connected agents can read run history but cannot delete it.

A project run is grouped on its project page, not in a workflow's **Runs** tab. **Run project** starts it, the **Latest run** card lists each workflow with its status and duration, and **Open run** opens that workflow's canvas with its **Runs** tab on that workflow run. The card also lists the project's earlier runs under **Run history**; choosing one shows it as **Earlier run**. Reports for the project run are under **Report** on the card.

## Worked Example: Fix a Failed Assertion and Rerun

1. Run a workflow whose Assertion node checks `status equals 200` against an endpoint that now answers 500. The run fails at the assertion, and the rest of that branch does not run.
2. Open the **Runs** tab from the toolbar. The failed run is the first row. Select it; its results load onto the canvas and the run view opens.
3. Find the Assertion node on the canvas and click its **Expand node** chevron. Each rule shows **Passed**, **Failed** or **Skipped**; the failed row carries its message, path, operator and expected value, as the run saw them.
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
