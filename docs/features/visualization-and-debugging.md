# Visualization and Debugging

*Read-mostly views that turn APIWeave's implicit dataflow and run data into
something you can see: variable provenance, masked-secret resolution confidence,
and the camera that follows a run on the canvas. None of them changes the
local-first, secret-safe contract, and no secret value is ever shown.*

## Prerequisites

- [Runs and Run History](runs.md) for running a workflow, the run view and its
  reports.
- A workflow with at least one run, for the run view and the secret badges.

## Table of Contents

- [1. Run Timeline and Waterfall](#1-run-timeline-and-waterfall)
- [2. Variable Provenance](#2-variable-provenance)
- [3. Masked-Secret Debug Confidence](#3-masked-secret-debug-confidence)
- [4. Camera-Follow During Runs](#4-camera-follow-during-runs)
- [5. Run Reports (JUnit and HTML)](#5-run-reports-junit-and-html)
- [6. Rerun from a Node, or Rerun Failed Branches](#6-rerun-from-a-node-or-rerun-failed-branches)
- [Troubleshooting](#troubleshooting)
- [Related](#related)

## 1. Run Timeline and Waterfall

The **Runs** tab's run view shows one row per executed node on a shared time
axis: a bar placed by the node's start time and sized by its duration. Parallel
branches overlap, so a slow branch or a Merge waiting on one is visible at a
glance. Clicking a row opens the node's detail card and frames that node on the
canvas.

See [The Run View](runs.md#the-run-view) for the run view, its figures, the
detail card and **Secrets used**.

## 2. Variable Provenance

### Where to find it

In the **Variables** panel, each variable card has a **Trace variable provenance**
button. Click it to open the provenance modal.

![Trace variable provenance showing a variable's producer and the nodes that consume it](https://apiweave.app/media/screens/variables-provenance.webp)

### What it shows

- **Produced by** — the node(s) whose *Store response as variables* extractor
  defines this variable, with the response path it extracts (for example
  `response.body.access_token`).
- **Consumed by** — the node(s) that reference `{{variables.NAME}}` anywhere in
  their config, with the fields that contain the reference (for example
  `headers`, `url` or `body`).
- A **Manual variable** empty state when a variable is defined by hand and no
  node produces or consumes it yet.

### How it is computed

Provenance is computed on the canvas from the live graph; there is no server
round-trip. A `computeProvenance(nodes)` utility walks every node's config:
extractor entries (`config.extractors`) become producers, and
`{{variables.NAME}}` placeholders found in any config string become consumers.
The result is published to a small Zustand store (`VariableProvenanceStore`) by
an effect in `WorkflowCanvas` and read by the Variables panel.

The effect only recomputes when a node's *config* actually changes (add or
remove an extractor, add a new placeholder), not on position-only drag frames,
so it stays cheap while you pan the canvas.

## 3. Masked-Secret Debug Confidence

### Where to find it

- In an HTTP request node's response panel, after a run: a **Secrets** row lists
  every `{{secrets.NAME}}` the node referenced, each with a badge.
- In the run view's detail card, under **Secrets referenced**.
- In the run view's **Secrets used** card, which covers the whole run.

### What it shows

Per referenced secret, a badge that says one of:

- **`NAME · environment`** (green) — resolved, and the value came from the
  environment scope.
- **`NAME · workspace`** (green) — resolved, from the workspace scope.
- **`NAME · missing`** (red) — the name was not set in any scope, so the
  placeholder was not substituted.

The value itself is **never** shown — only that a substitution happened and
which scope won. This is safe metadata; the masking layer that redacts
secret-looking variables in run snapshots and exports is unchanged.

### How it is captured

When a run starts, the scheduler scans the workflow graph for
`{{secrets.NAME}}` references and resolves each down the environment →
workspace chain. Alongside the plaintext map handed to the executor, it records
a safe `resolvedSecrets` array on the run:

```ts
interface ResolvedSecretInfo {
  name: string
  scopeType: "environment" | "workspace" | null
  resolved: boolean
}
```

This is persisted per run (a targeted metadata patch, never a whole-row write)
and exposed through the run read. Each node's run result also carries
`secretRefs` — the names it referenced — so the renderer can cross-reference the
two without ever receiving a value.

## 4. Camera-Follow During Runs

A run is meant to be watched without the view moving around. How much it moves
depends on the size of the workflow.

### What it does

- **If the whole workflow fits with readable step names**, the view shows all of
  it when the run starts and then stays still. Watch the steps change colour.
- **A larger workflow is followed.** The camera first steps back, then follows one
  branch at a time. It never moves past the edge of the workflow. In the
  [Rows layout](canvas.md#arranging-a-workflow) the view mostly moves down.
- **Any manual gesture takes over.** Zooming, panning or using fit-view while
  the camera is moving stops the follow immediately, so your view is never
  taken from you.
- A **Resume follow** pill appears at the top of the canvas whenever the camera
  is not currently following. Click it to hand control back and resume tracking
  the run.
- The **minimap freezes** while the camera is in motion, so the moving viewport
  does not smear the minimap; it unfreezes the moment you take over.

![The run camera following the active node, then Resume follow handing control back after a manual pan](https://apiweave.app/media/docs/runs-camera-follow.webp)

### Privacy and safety

- No secret **value**, ciphertext or key material is stored, streamed or shown
  by any of these features. Only names, scopes, booleans and timestamps.
- The existing `sanitizeVariablesForExport` pass still redacts secret-looking
  variables in run history.
- URLs continue to forbid `{{secrets.*}}` substitution (the executor's
  `allowSecrets: false` guard is unchanged).

## 5. Run Reports (JUnit and HTML)

Export any finished run as a **JUnit XML** file for CI dashboards or as a single
**HTML** page to share.

### Where to find it

- **One workflow run**: in the run view's header `⋯` menu, or the `⋯` menu on
  the run's row in the **Runs** tab, choose **Export JUnit XML** or **Export
  HTML report**.
- **A project run**: on the project page, open **Report** on the **Latest run**
  card (**Earlier run** when a history row is selected) and choose **JUnit XML**
  or **HTML report**.

Either way, APIWeave asks where to save the file. Reports are built when you
export them and are not kept anywhere else.

In CI, `apiweave run --reporter junit,html` writes the same reports from the
command line; see [Run Tests in CI](../guides/ci.md).

### What it contains

- One `<testsuite>` per workflow run: a single run gives one, a project run one
  per workflow, in run order.
- One `<testcase>` per node that ran, named by its label. Start and End nodes
  are not test cases. An assertion node is one test case; when it fails, its
  failed rules (source, path, operator and why) are the failure text.
- A failed node becomes a `<failure>` with its message: the failed assertion
  rules, an unexpected status code, or the stored error. A node that was
  skipped or never finished is `<skipped>`.
- A node that passed with warnings lists them: an extractor that found no value,
  a contract warning, or warnings inside a called workflow.
- A run that failed, was cancelled or was interrupted without any failed node
  gets a failing `Run` test case, so CI never reads it as passing.
- A workflow in a project run whose run was not stored is one test case:
  failed when the workflow failed, was cancelled or was interrupted, skipped
  otherwise.
- Times are in seconds.

When steps failed, the HTML page starts with a list of them grouped by kind, such
as unexpected status or timed out, each linked to its details.

The HTML page has the same suites and steps, with each HTTP node's method, URL
and status code. It is self-contained: inline styles, no scripts, nothing
loaded from the network.

### Privacy and safety

A report is built from the stored run, after secret values have been masked.
Because it is a file meant to leave the app, it goes further than run history:
it carries no request or response headers or bodies and no variables, and URLs
keep only their origin and path (a query string or fragment reads `<REDACTED>`,
though run history keeps the query, with only credentials read as `<SECRET>`). Open
the run in APIWeave for the full evidence.

## 6. Rerun from a Node, or Rerun Failed Branches

After a step fails, fix it and rerun only that part. The steps upstream are not
sent again: the rerun reuses the results and variables an earlier run stored for
them.

Start a rerun from **Run options** beside **Run**, from a step's **Run from
here** menu, or from a failed run's icon in the **Runs** tab. What runs, what is
reused, and what a masked value prevents are covered in
[Rerun Part of a Workflow](runs.md#rerun-part-of-a-workflow).

## Troubleshooting

- **If timeline bars have no horizontal position**, the run predates per-node
  timestamps. Re-run the workflow to capture them.
- **If a variable shows no producer**, it was defined manually rather than by
  an extractor, or the producing node's extractor was removed.
- **If a secret badge reads missing**, no scope in the chain declares the key.
  Add it through the Secrets write flow on the environment or workspace scope.
- **If the camera will not follow after you pan**, click **Resume follow** at
  the top of the canvas. Any manual gesture suspends the follow until you do.
- **If a report is missing from a run**, the run has not finished. Reports are
  built from a stored, finished run.

## Related

- [Runs and Run History](runs.md) — the run list, the run view, reruns and
  reports.
- [Variables and Extractors](variables-and-extractors.md) — the placeholder
  namespaces and extractor model that provenance traces.
- [Environments and Secrets](environments-and-secrets.md) — the encrypted secret
  store and scope chain that resolution confidence reports on.
- [The Canvas](canvas.md) — the canvas and the run camera.
- [Documentation Hub](../README.md)
