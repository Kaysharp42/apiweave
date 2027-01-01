# Projects

*Group workflows into one ordered run: create a project, add and order its workflows, run them against one environment, and move the whole project to another machine as an `.aweproject` bundle.*

## Prerequisites

- At least one saved workflow. See [The Canvas](canvas.md).
- Familiarity with the per-node **Continue on failure** toggle, covered in [The Canvas](canvas.md#failure-handling).

## Table of Contents

- [What is a Project](#what-is-a-project)
- [Use Cases](#use-cases)
- [Creating a Project](#creating-a-project)
- [Adding Workflows to a Project](#adding-workflows-to-a-project)
- [Ordering Workflows](#ordering-workflows)
- [Enabled and Continue/Stop](#enabled-and-continuestop)
- [Running a Project](#running-a-project)
- [Run on a schedule](#run-on-a-schedule)
- [Reading a Project Run](#reading-a-project-run)
- [Watch a Project Run](#watch-a-project-run)
- [Export and Import (.aweproject)](#export-and-import-aweproject)
- [Dry-Run Validation](#dry-run-validation)
- [References Only (No Secrets in Bundles)](#references-only-no-secrets-in-bundles)
- [Troubleshooting](#troubleshooting)
- [Related](#related)

## What is a Project

A project is a named list of workflows with one saved order and two settings per row: whether the row is enabled, and whether a failure lets the run continue. A project belongs to one workspace, and a workflow belongs to at most one project.

```text
Project: "Checkout API"
  1. Auth          (enabled)   Continue
  2. Add to cart   (enabled)   Continue
  3. Pay           (enabled)   Stop
  4. Visual check  (disabled)  Continue
```

The project's page runs the list with **Run project**; see [Running a Project](#running-a-project). Each workflow in the run is an ordinary run with its own entry in that workflow's **Runs** tab.

## Use Cases

Projects map directly to how you organize test work. Three common patterns:

- **Feature grouping**: every workflow that covers the same feature area lives in one project. A "Checkout API" project contains the auth, cart, payment, and receipt workflows for checkout.
- **Release cycles**: group the smoke and regression workflows you want to run for a release. A "Release 2.4" project runs the same workflows in the same order against staging and production environments.
- **Service ownership**: assign one project per service boundary. You can then run that service's tests without running unrelated workflows.

A workflow can belong to at most one project at a time. Moving it to a different project removes it from the first.

## Creating a Project

1. Select **Projects** in the sidebar's navigation. The sidebar lists the workspace's projects, and each row expands to show the workflows in it.
2. Click **New project** in the sidebar header. When the list is empty, **Create project** in the empty state opens the same dialog.
3. The **Projects** dialog lists the existing projects. Click **New project** at the bottom to open the **Create project** form.
4. Fill in **Project name** (required), an optional **Description**, and pick a **Project color**.
5. Click **Create**.

```text
Project: "Checkout API"
  description: End-to-end checkout flow
  color:       green
  workflows:   (empty)
```

The project appears in the sidebar and in the dialog. To change its name, description, or color later, click the pencil on its row in the dialog, edit the fields, and click **Update**. To delete it, use **Delete project…** in its sidebar row menu, or the trash icon in the dialog. Both confirm with `Delete project "<name>"? A project can only be deleted when it has no workflows. Move or remove them first. This cannot be undone.` A project must be empty: move each workflow out with **Move to project…** and **No project** first. If any workflow remains, the delete is refused with `This project still has workflows. Move or remove them before deleting it.`

The dialog's row also carries the agent button and a numbered-list icon, **Manage workflow order**, covered in [Ordering Workflows](#ordering-workflows).

The sidebar project row's menu offers **Open project**, **Rename…**, **Move to workspace…**, **Add workflow…**, **Export…** and **Delete project…**. **Move to workspace…** moves the project and every workflow in it to another workspace. Hovering or keyboard-focusing the row reveals the agent button, **Open project** and **Export project**. Clicking the row itself still only expands or collapses it.

## Adding Workflows to a Project

A workflow is attached from either side. The attach actions write immediately; there is no separate save.

**From the project page**:

1. Open the project's page (see [Running a Project](#running-a-project) for how to open it).
2. In the **Workflows** card, click **New workflow…** to create one in the project, or **Assign existing…** to pick a workflow that is not in this project yet. Assigning one that belongs to another project moves it. The two actions also sit in the empty state, where **Create workflow** replaces **New workflow…**.

**From the sidebar**:

1. Select **Projects** and expand the project.
2. **Add workflow** creates a new workflow in the project. **Assign** lists the workflows that are not in this project; assigning one that belongs to another project moves it.

**From the workflow**:

1. Open the workflow on the canvas and choose **Move to project…** from the ⋯ menu on the canvas toolbar.
2. In the **Move "<workflow name>" to project** dialog, pick a project and click **Move**.

![Choosing Move to project… on a workflow and picking its destination project](https://apiweave.app/media/docs/projects-move.webp)

The workflow row in the sidebar offers the same **Move to project…** item. The project row's **Add workflow…** also creates a new workflow in that project.

To take a workflow out of a project, use **Move to project…** and pick **No project**, or click **Remove** in the **Manage workflows** view. **Remove** writes the unassign immediately — it does not wait for **Save order** — and the workflow reappears under **Add more workflows**, ready to be assigned again.

## Ordering Workflows

The run order is saved per project. New workflows join at the end.

1. Select **Projects**, then click **New project** in the sidebar header to open the **Projects** dialog.
2. On the project's row, click the numbered-list icon (tooltip **Manage workflow order**). The view is titled **Manage workflows: <project name>**.
3. Under **Execution order (drag to reorder)**, drag a row by its grip handle to a new position.
4. To add a row, pick a workflow in **Add more workflows**, or choose **New workflow…** to create one in the project.
5. Click **Save order** to save the new order and each row's Enabled/Continue setting. **Cancel** closes without saving the order; a workflow created or assigned under **Add more workflows**, and a **Remove**, are already written and stay.

![Manage workflows: dragging a row to reorder it, setting Continue or Stop, then saving the order](https://apiweave.app/media/docs/projects-manage-order.webp)

Each row also carries its enabled toggle and its Continue/Stop button, described next, and a **Remove** icon that takes the workflow out of the project at once.

**Add more workflows** lists workflows that are not in this project. Picking one assigns it — the same membership write as **Assign existing…**, so one that belongs to another project moves — and appends it to the order. A workflow that is only in an old saved order never runs; membership is what counts.

```text
Execution order (drag to reorder)
  1  Auth          3 nodes   [eye]  Continue  [x]
  2  Add to cart   4 nodes   [eye]  Continue  [x]
  3  Visual check  2 nodes   [eye-off] Continue [x]
  4  Pay           6 nodes   [eye]  Stop      [x]
```

Rows dragged in the view are only reordered in memory until **Save order**. **Remove** is different: it unassigns the workflow at once, as the bullet above describes.

An expanded project in the sidebar lists its workflows in this same order. Dragging one there, or choosing **Move up** or **Move down** in its row menu, changes the run order and saves it at once. The projects themselves are reordered the same way; see [Reorder the lists](app-tour.md#reorder-the-lists).

## Enabled and Continue/Stop

The two controls in each row of **Manage workflows** decide what a project run does with that workflow.

- **Enabled / Disabled** (the eye icon). A disabled row is skipped and does not appear in the project run at all. It stays in the list, so the order of the other rows does not change.
- **Continue / Stop**. **Continue** means a failed workflow lets the next one run; the project run still ends **Failed**. **Stop** means the failure stops the project run: the workflows after it are **Skipped**.

Both are project settings for that row. They are independent of the workflow's own **Continue on failure** settings inside its nodes, which decide whether a failing node stops that workflow's run.

```text
Project: "Checkout API"
  1. Auth          Continue   (failure: go on to Add to cart)
  2. Add to cart   Continue   (failure: go on to Pay)
  3. Pay           Stop       (failure: stop, nothing after it runs)
```

If every row is disabled, **Run project** refuses with `This project has no enabled workflows to run.` Enable at least one row and click **Save order**.

## Running a Project

1. Right-click the project in the sidebar and choose **Open project**, or click **Open project** in the row's hover strip. The row itself only expands or collapses it. The project's page is where the run lives; use **Back** to return to the workflow list.
2. In the title row, choose the **Environment** every workflow runs against. The workspace default is preselected; **No environment** runs them with none.
3. Click **Run project**. The button is disabled while a run is starting or live, and while the project has no workflows.

![The project page with its Environment, Run project, Latest run and Workflows cards](https://apiweave.app/media/screens/projects-page.webp)

The run executes the enabled workflows one at a time, in the saved order. A workflow added after the order was last saved runs after the ordered ones. Every workflow runs against the chosen environment and starts from its own variables; values do not pass between workflows.

Before anything is sent, APIWeave checks every workflow the run would start. If one references an environment variable or secret that is not set, the run is refused and **Missing environment variables and secrets** lists what each workflow lacks. Fill those in, then start the run again.

## Run on a schedule

A project can run by itself at a local time chosen on its **Schedule** card, under the runs. One schedule belongs to each project. Pick **Every hour** (with a minute), **Every day**, **Every weekday**, or **Every week** on a day, at the local time of this computer. Choose one environment or **No environment**; the environment is part of the schedule. An environment that was deleted stops the run and is never replaced by **No environment**.

The schedule runs only while APIWeave is running, with the window open or in the tray. A time that passes while APIWeave is closed or the computer is asleep is not caught up: the card shows **Missed on …: APIWeave was not running, or the computer was asleep.** A time that falls while the project is still running is missed too, and the card says the last run was still going. However many times were missed, the card shows one line. A failed scheduled run sends a system notification, **<project name> failed on schedule**; clicking it opens the project.

Before a schedule is saved, **Secrets sent while nobody is here** lists each workflow that would send secrets, with its secret names, the destinations it sends them to, and a line when its scripts can read them. **Saving allows exactly this. If it changes, the run is refused until you save the schedule again.** If the project's workflows change afterwards so that a workflow sends another secret, reaches another destination, or adds a script, that workflow is refused without a question, and its run says why until the schedule is saved again. If a workflow's files are not covered by an **always** answer, the run is refused as well; no question is asked while nobody is there. A scheduled run uses the browser headless.

Before the next run, the card says what changed and offers **Look at the list…**: **What this project sends has changed since the schedule was saved. The next run is refused until you look at the list and save again.** In the dialog, **New since the last save is marked.** and entries with something new come first.

A schedule stays on this computer. It is not in an export, a git repository or a project bundle, and a cloned workspace never starts runs by itself. Only a person can make, change or remove a schedule; agents and MCP tools cannot.

## Reading a Project Run

The first card shows **Latest run** once the project has a run, and **Earlier run** when a run picked from the history is shown.

- The header carries the run's status badge and its start time with the environment name.
- **Cancel** stops the workflow that is running and skips the rest; the project run ends **Cancelled**. Cancelling that workflow's own run from its canvas has the same effect.
- **Report** is available once the run is finished. It exports **JUnit XML** or an **HTML report**, with one test suite per workflow in run order. A workflow that never ran appears as a skipped test case. See [Run reports](visualization-and-debugging.md#5-run-reports-junit-and-html).
- **Watch**, on a finished run, plays the whole project run as one video. See [Watch a Project Run](#watch-a-project-run).
- The figure strip counts **Workflows**, **Passed**, **Failed**, and the run's **Duration**.
- Each workflow row shows its position, name, duration, and status: Pending, Running, Passed, Failed, Cancelled, Interrupted or Skipped. **Open run** opens that workflow's canvas with its **Runs** tab on that run. Rows that never started have no run to open.

The **Run history** card appears once the project has more than one run. Each row shows the run's status, its start time and environment, and how many workflows passed. Select a row to show it in the card above.

APIWeave keeps the newest 50 finished project runs per project. Each workflow's own run also follows the workflow's run history retention, so an old project run can point at a workflow run that has since been pruned. Quitting APIWeave mid-run marks the project run **Interrupted**; it is not resumed on the next launch.

A CI pipeline can run an exported `.aweproject` the same way, without the app: `apiweave run project.aweproject --env Staging`. See [Run Tests in CI](../guides/ci.md).

An agent connected over MCP can start a project run with `projects_run` and follow it with `projects_getRun`. A workflow in an agent's project run that would send stored secrets waits for your approval first, as any agent-started run does. See [MCP Integration](mcp-integration.md).

## Watch a Project Run

**Watch** plays every workflow of a finished project run in one short video, for a release review or a ticket.

[![A project run's video: a failed payment request, 503 where 200 was expected](https://apiweave.app/media/posters/run-video-release-project.webp)](https://apiweave.app/media/video/run-video-release-project.mp4)

This example was made on a made-up shop. Click the picture to play it.

- **The first card** gives the result at once, with how many workflows passed, failed and did not run.
- **A strip under the title** has one piece for each workflow, and fills in green or red as they play.
- **A workflow that passed** is one scene with the list of its steps.
- **A browser workflow** shows the page moving, step by step, with a pointer where each step clicked or typed. Passed steps in a row that have no moving pictures, such as API requests, share one scene with their list. When it has more than 40 steps, or its moving pictures are no longer kept, its passed steps are one scene with the list and the page they ended on.
- **A workflow that failed** shows its passed steps together, then the failed step by itself, with the expected and the received value.
- **The last card** counts the workflows and the checks that passed and the time from start to end, then lists the workflows that failed and why, those that did not run, and those that passed.

Type a **Video title**, such as `Release 2.4`, to replace the project's name on the first card. **Workflows** chooses which ones to show. The last card names the ones you left out with their results, failures first, and the overall result stays the project run's own.

Turn on **Every step** to play each step by itself. **Show on canvas** opens the workflow's run at the current step, and **Save video** makes a file. The controls, what a video can show, and what to check before you share it are the same as for one run. See [Watch a Run](runs.md#watch-a-run).

The title and the choice of workflows are not kept when you close the video. A workflow whose own run is no longer in its history appears only on the last card.

## Export and Import (.aweproject)

Projects travel as `.aweproject` files. The file is a JSON archive with these sections:

- **Project metadata**: name, description, color, and the saved workflow order.
- **Workflows**: every workflow attached to the project, with nodes, edges, variables, and per-workflow settings.
- **Environments**: the environments the project's workflows are saved with, carrying their variables. Values that look like credentials are replaced with `<SECRET>`.
- **Secret references**: the secret names and the scope each belongs to, so the destination operator can re-create them. No secret values, no ciphertext, no private keys.
- **Metadata**: the export time, schema version, and counts.

To export:

1. Select **Projects** in the sidebar.
2. On the project's row, click **Export project** in the hover strip, or open the row menu and choose **Export…**.
3. In **Export project: <project name>**, keep **Include environments** checked to carry the environments, then click **Download project bundle**.
4. Save the `.aweproject` file somewhere safe.

To import:

1. Select **Projects** in the sidebar.
2. Open the **Import** menu in the sidebar header and choose **Project (.aweproject)**.
3. Drag the file onto **Drag & drop project bundle**, or paste its JSON into **Or paste JSON**.
4. Choose **Create new project** and type a name, or **Import to existing project** and pick the project.
5. Click **Validate** for the dry-run report, then **Import project**.

Imports always create new workflow records; existing workflows are not overwritten. Every environment in the bundle is created fresh on the destination, carrying the bundle's variables. An existing environment with the same name is not re-used or merged.

A Call workflow node follows its target into the import: when the target is in the same bundle, the node points at the imported copy. A target outside the bundle is kept when it already exists in the destination workspace, and cleared otherwise; the node then needs a target again.

The same **Import** menu offers **Postman**, which turns a Postman Collection v2.1 into a new project, or adds it to an existing one, after a preview. See [Migrate from Postman](../guides/migrating-from-postman.md).

A `.aweproject` file is the way to hand someone a copy of one project. To keep a whole workspace under version control instead, track it in a local git repository (one JSON file per project, workflow and environment) that `apiweave run` also reads. See [Keep Tests in a Git Repository](../guides/git-workflows.md).

## Dry-Run Validation

**Validate** runs the import check without writing anything to the database. Its **Validation results** card reports:

- **Valid project bundle**, or the errors that make the bundle unusable.
- **Workflows**, **Environments**, **Secrets**, and **Missing secrets** counts.
- Warnings, including a schema version that differs from the one this app writes, and each secret reference that is not in the destination workspace.

```text
Validation results
  Valid project bundle
  Workflows: 3    Environments: 1
  Secrets: 3      Missing secrets: 2
  Secret 'API_KEY' not found in target workspace
  2 secret reference(s) missing in target workspace — they must be re-created manually after import
```

If the card shows only **Valid project bundle**, the import is clean. If it lists missing secrets, decide whether to import and re-create those values on the destination, or cancel.

## References Only (No Secrets in Bundles)

The `.aweproject` schema exports references only. The bundle does not carry:

- Secret values, in any form.
- Sealed-box ciphertext, because the destination instance has its own install keypair.
- Private keys. Each install derives its own single keypair from the local keyfile.

Concretely, the bundle looks like this for the secret side:

```json
{
  "schemaVersion": "2.0",
  "type": "aweproject",
  "secretReferences": [
    {
      "name": "API_KEY",
      "scopeType": "workspace",
      "scopeId": "ws_123"
    }
  ]
}
```

The reference tells the destination operator which scope the key should live in. The operator re-creates the value through the Libsodium write flow on the destination instance. After import, the `{{secrets.NAME}}` placeholders have no value until you re-enter it in the destination scope, and a run that reads one is refused with **Missing environment variables and secrets** until then.

This is intentional. Each instance has its own Libsodium keypair and its own encryption key, and shipping ciphertext across would not help. The bundle is a portable shape, not a portable vault.

## Troubleshooting

- **If a workflow will not leave a project**, open its **Move to project…** dialog (the ⋯ menu on the canvas toolbar, or the workflow's row menu in the sidebar) and pick **No project**. The move is written immediately.
- **If deleting a project reports `This project still has workflows. Move or remove them before deleting it.`**, move those workflows out with **Move to project…** and **No project**, then delete the empty project.
- **If a workflow you do not want in the project still runs**, it is still a member. Open **Manage workflows** and click **Remove**, or use **Move to project…** and **No project**; either unassigns it at once. A workflow that is only named in the saved order never runs.
- **If the order reverts after a drag**, click **Save order**. Drag-and-drop updates the list in memory only.
- **If Run project reports `This project has no enabled workflows to run`**, every row is disabled or the project has no workflows. Enable a row in the **Manage workflows** view and click **Save order**.
- **If a project run stops earlier than expected**, the failed workflow's row is set to **Stop**. Open the **Manage workflows** view and change it to **Continue** if the rest should still run.
- **If an earlier run is missing from Run history**, the project keeps the newest 50 finished runs. Export the reports you need before older runs are pruned.
- **If the Open run button is absent from a workflow row**, that workflow never started: it was skipped after an earlier stop, or the run was cancelled before it began.
- **If secrets are missing after import**, open **Secrets** for the destination environment or workspace and add each referenced key through the write flow. The bundle references the names and scopes but never the values.
- **If a Call workflow node fails with `Call workflow node has no target workflow configured` after an import**, its target was not in the bundle and does not exist in the destination workspace, so the import cleared it. Import the target too, or pick a target in the node.

## Related

- [The Canvas](canvas.md)
- [Run reports](visualization-and-debugging.md#5-run-reports-junit-and-html)
- [Run Tests in CI](../guides/ci.md)
- [Keep Tests in a Git Repository](../guides/git-workflows.md)
- [Variables, Extractors, and JSON Editor](variables-and-extractors.md)
- [Concepts: Project](../getting-started/concepts.md#project)
