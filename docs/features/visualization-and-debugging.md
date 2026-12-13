# Visualization and Debugging

*Read-mostly views that turn APIWeave's implicit dataflow and run data into
something you can see: a per-run timeline, variable provenance, and masked-secret
resolution confidence. Every one is additive — no change to the local-first,
secret-safe contract, and no secret value is ever shown.*

## What's new

1. **Run timeline / waterfall** — a per-run Gantt view of every node's execution
   window, so you can see what ran in parallel, what was the bottleneck, and
   where a Merge stalled waiting on a slow branch.
2. **Variable provenance** — click any variable in the Variables panel and trace
   it back to the node + extractor path that produced it, and forward to every
   node that consumes it via `{{variables.NAME}}`.
3. **Masked-secret debug confidence** — a value-free indicator showing whether
   each `{{secrets.NAME}}` reference resolved and at which scope, so the
   write-only secret model stops being guesswork.

---

## 1. Run timeline / waterfall

### Where to find it

Open the **Runs** tab (the Runs button on the canvas toolbar, or **Runs** in the
`⋯` menu) and select a run. It loads onto the canvas, and its run view opens in
the tab beside it. Selecting a run while the workflow is running keeps the live
run on the canvas: the tab shows the recorded run with a notice, and after the
live run ends, selecting the run again loads it.

The Runs tab lists the newest runs first, 20 at a time (**Load more** fetches
the next page). Each workflow keeps its newest 100 runs, counting all the
iterations of a data-driven run as one; when a run finishes, older finished
runs are deleted. The `⋯` menu on a row exports or deletes that run, and
**Clear history** deletes every finished run of the workflow. Runs still in
progress are never deleted. Agents connected through MCP can read run history
but cannot delete it.

### What it shows

- A summary header: run status, total duration, and a count of secret references.
- A **waterfall** — one row per executed node, with a colored bar positioned by
  the node's start time relative to the run start and sized by its execution
  duration. Bars are colored by outcome (green = passed, red = failed, grey =
  skipped). Parallel branches overlap on the timeline naturally.
- Click a row to see a detail card: status, duration, start/finish times, HTTP
  status code, the error message (if any), and the secrets that node referenced
  with their resolution status. The same click frames that node on the canvas.

### How timing is captured

Each node now records an ISO `startedAt` / `completedAt` pair on the injected
run clock, stored on the per-node run result. The run already carried a
run-level `startedAt` / `completedAt` / `duration`; the per-node windows are
additive. Runs recorded before this feature had no per-node timestamps, so
those rows degrade to duration-only bars (no horizontal placement).

### Data contract (additive)

`RunResult` gained two optional fields:

```ts
startedAt?: string | null   // ISO timestamp the node began executing
completedAt?: string | null // ISO timestamp the node finished
```

These ride in the run's persisted results and flow to the renderer over the
existing `runs.get` IPC channel. The lean live progress stream
(`run.started` / `node.status` / `run.finished` events) is unchanged — the
timeline is a post-run read.

---

## 2. Variable provenance

### Where to find it

In the **Variables** panel, each variable card has a **trace** (branch) icon next
to its edit/delete actions. Click it to open the provenance modal.

### What it shows

- **Produced by** — the node(s) whose *Store response as variables* extractor
  defines this variable, with the response path it extracts (e.g.
  `response.body.access_token`).
- **Consumed by** — the node(s) that reference `{{variables.NAME}}` anywhere in
  their config, with the fields that contain the reference (e.g. `headers`,
  `url`, `body`).
- A **Manual variable** empty state when a variable is defined by hand and no
  node produces or consumes it yet.

### How it's computed

Provenance is computed on the canvas from the live graph — no server round-trip.
A `computeProvenance(nodes)` utility walks every node's config: extractor
entries (`config.extractors`) become producers, and `{{variables.NAME}}`
placeholders found in any config string become consumers. The result is
published to a small Zustand store (`VariableProvenanceStore`) by an effect in
`WorkflowCanvas` and read by the Variables panel.

The effect only recomputes when a node's *config* actually changes (add/remove
an extractor, add a new placeholder), not on position-only drag frames, so it
stays cheap while you pan the canvas.

---

## 3. Masked-secret debug confidence

### Where to find it

- In a node's **response panel** (open an HTTP node after a run): a *Secrets*
  row lists every `{{secrets.NAME}}` the node referenced, each with a badge.
- In the **run view's** detail card and the run-level *Secrets used*
  summary at the top of the run view.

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

### How it's captured

When a run starts, the scheduler scans the workflow graph for
`{{secrets.NAME}}` references and resolves each down the environment → workspace
chain. Alongside the plaintext map handed to the executor, it now records a
safe `resolvedSecrets` array on the run:

```ts
interface ResolvedSecretInfo {
  name: string
  scopeType: "environment" | "workspace" | null
  resolved: boolean
}
```

This is persisted per-run (a targeted metadata patch, never a whole-row write)
and exposed via `runs.get`. Each node's run result also carries `secretRefs` —
the names it referenced — so the renderer can cross-reference the two without
ever receiving a value.

---

## 4. Camera-follow during runs

While a run executes, the canvas can track it so the active node stays in view
on large workflows.

### What it does

- When a run starts, the camera smoothly follows execution one branch at a
  time (a damped-spring tracker that picks the active "run front" — the deepest
  in-progress node on the branch the camera is following).
- **Any manual gesture takes over.** Zooming, panning, or using fit-view while
  the camera is moving stops the follow immediately, so your view is never
  stolen.
- A **Resume follow** pill appears at the top of the canvas whenever the camera is
  not currently following. Click it to hand control back and resume tracking
  the run.
- The **minimap freezes** while the camera is in motion, so the moving
  viewport does not smear the minimap; it unfreezes the moment you take over.

### Privacy and safety

- No secret **value**, ciphertext, or key material is stored, streamed, or shown
  by any of these features. Only names, scopes, booleans, and timestamps.
- The existing `sanitizeVariablesForExport` pass still redacts secret-looking
  variables in live `node.status` snapshots and run history.
- URLs continue to forbid `{{secrets.*}}` substitution (the executor's
  `allowSecrets: false` guard is unchanged).

---

## 5. Run reports (JUnit and HTML)

Export any finished run as a **JUnit XML** file for CI dashboards or as a
single **HTML** page to share.

### Where to find it

- **One workflow run**: in the **Runs** tab, the `⋯` menu on a finished run's
  row exports its JUnit XML or HTML report.
- **A project run**: on the project page, **JUnit XML** and **HTML report** in
  the **Project runs** card export the selected project run once it has
  finished.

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
- A run that failed, was cancelled or was interrupted without any failed node
  gets a failing `Run` test case, so CI never reads it as passing.
- A workflow in a project run that never ran (skipped, or its run deleted from
  the **Runs** tab) is one skipped test case.
- Times are in seconds.

The HTML page has the same suites and steps, with each HTTP node's method, URL
and status code. It is self-contained: inline styles, no scripts, nothing
loaded from the network.

### Privacy and safety

A report is built from the stored run, after secret values have been masked.
Because it is a file meant to leave the app, it goes further than run history:
it carries no request or response headers or bodies and no variables, and URLs
keep only their origin and path (a query string or fragment reads `<REDACTED>`,
though run history keeps the address whole). Open the run in
APIWeave for the full evidence.

## 6. Rerun from a node, or rerun failed branches

After a step fails, fix it and rerun only that part of the workflow. The steps
upstream are not sent again: the rerun reuses the results and variables an
earlier run stored for them.

### Where to find it

- **Run from here**: a step's action menu — its **⋯** button, or right-clicking
  it, which open the same menu. Runs that step and everything downstream of it,
  reusing the **latest run** of the workflow for everything upstream.
- **Rerun failed branches**: the arrow beside **Run** on the toolbar, and the
  rerun icon on a failed run in the **Runs** tab. Reruns every step the run
  failed, and everything downstream of them, reusing that run for the rest. The
  toolbar menu also lists each failed step of the latest failed run as **Run
  from <step>**.
- **Agents**: `runs_create` takes `resume: { nodeId }` (run from a node) or
  `resume: {}` (rerun failed steps), with `fromRunId` to pick the run to reuse.
  The usual approval prompt applies when the rerun would send secrets.

A rerun is an ordinary run in the **Runs** tab, marked **Rerun of <run>**, and the run
records the run it reused (`resumeFromRunId`). Its results are only the steps it
ran; the canvas shows those. A rerun of a rerun works: it also reuses what its
source run had itself reused.

### What runs, and what is reused

- The entry steps and everything downstream of them run. When one entry is
  downstream of another, it runs in order as part of the first one's branch,
  not twice.
- Every step outside that set keeps its result from the source run, so
  `{{prev...}}` and `{{<nodeId>...}}` read what they read then, and the source
  run's variables are the starting variables (the workflow's own defaults are
  overridden by them; `variables` passed with the run override both).
- A **Merge** in the rerun joins branches it does not rerun with their stored
  results. A branch that did not pass in the source run counts as failed, so
  `Rerun failed branches` (which reruns it) is the way to retry a merge.
- `{{secrets.*}}` and `{{env.*}}` resolve fresh, as in any run.

### What cannot be reused

Run history never stores a secret: a secret's value, and any variable whose name
or value looks like a credential (`token`, `password`, a bearer token…), is
stored as `<SECRET>`, and response bodies over 1 MiB are stored cut short. A
rerun never sends either:

- A rerun that reads a masked variable the steps it runs do not set themselves
  is refused before it starts, naming the variable — for example
  `Cannot rerun: {{variables.authToken}} is stored masked in run …`. Rerun from
  the step that sets it (the login step), or run the whole workflow.
- A step that reads a stored result that was masked or cut short fails with
  `Not rerun: {{login.body.token}} was masked in the source run…`, before its
  request is sent.

The source run must have finished, and a rerun starts at a step, not at Start
or End.

## Related

- [Workflows and Nodes](workflows-and-nodes.md) — node types, running, and the run camera.
- [Variables and Extractors](variables-and-extractors.md) — the placeholder
  namespaces and extractor model that provenance traces.
- [Environments and Secrets](environments-and-secrets.md) — the encrypted secret
  store and scope chain that resolution confidence reports on.
- [Documentation Hub](../README.md)
