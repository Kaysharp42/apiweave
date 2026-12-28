import type { TutorialChapter } from "../../types";
import { appName } from "@shared/utils/appName";

/**
 * Chapter 4 — Debug and observe. Runs and history, the visualization
 * surface (timeline, provenance, secret confidence and the run camera), and
 * load runs.
 */
export const debugAndObserveChapter: TutorialChapter = {
  id: "debug-and-observe",
  title: "Debug and observe",
  summary:
    "Run, cancel and inspect; read the timeline, trace variables, and follow the camera; run a data set; restore an earlier version; then measure a workflow under load.",
  lessons: [
    {
      id: "runs-history",
      chapterId: "debug-and-observe",
      title: "Runs and run history",
      summary:
        "Running and cancelling, node states, the Runs tab and its run view, rerunning only the steps that failed, exporting a report, and removing runs from history.",
      outcome:
        "You can run a workflow, read exactly what each node did, find any earlier run, rerun only what failed, export a report, and clear history.",
      keywords: [
        "run",
        "cancel",
        "runs tab",
        "run view",
        "history",
        "node status",
        "response",
        "failure",
        "unresolved placeholder",
        "timing",
        "duration",
        "rerun",
        "rerun failed branches",
        "run from here",
        "junit",
        "html report",
        "delete run",
        "clear history",
        "load more",
      ],
      durationMinutes: 6,
      prerequisites: ["A workflow with at least one HTTP request node."],
      steps: [
        {
          title: "Run the workflow",
          instruction:
            "Select an environment in the canvas toolbar and click Run (or press Ctrl+R / F5).",
          detail:
            "Run executes the full graph from the Start node. The floating status bar at the bottom of the canvas reports Running… while it goes, then Last run passed or Last run failed with the run's duration.",
        },
        {
          title: "Cancel a run in flight",
          instruction:
            "While a run is going, the Run button becomes Cancel. Click it to stop the run.",
        },
        {
          title: "Read node states on the canvas",
          instruction:
            "Watch nodes change state as they execute: idle, running, success, error, warning/retry, and skipped. Each state carries a colour, a glyph and, where space allows, a label.",
          detail:
            "A skipped node shows a dash, never a check — it is a distinct state, not a success with a caveat.",
        },
        {
          title: "Inspect one node's result",
          instruction:
            "Double-click a node after the run to open its editor and output. Use the Tree tab to browse the response, and the Raw tab to read the exact body.",
          detail:
            "The request bar shows the method and URL that ran, and Copy as cURL copies the configured request.",
        },
        {
          title: "Open the Runs tab",
          instruction:
            "Click Runs in the canvas toolbar, or press Ctrl+K and choose Show runs, to open the Runs tab beside the canvas. Select a run to load its node results back onto the canvas.",
          detail:
            "The list is newest first and loads 20 runs at a time with Load more. The run whose results are on the canvas is marked On canvas.",
        },
        {
          title: "Read a failure",
          instruction:
            "For a failed node, read the error message and status. The run records unresolved placeholders per node, so a missing or misspelled key is named rather than silent.",
        },
        {
          title: "Read the run view",
          instruction:
            "With the run selected, read its figures for duration, nodes and failed nodes, the Secrets used card, and the waterfall of every executed node.",
          detail:
            "Click a waterfall row to see that node's duration, start and finish times, status code and error, and to frame it on the canvas. A live run with no results yet says Waiting for the first node to finish…",
        },
        {
          title: "Rerun what failed",
          instruction:
            "Fix the failed step, then open Run options beside Run and choose Rerun failed branches. To start at one failed step instead, choose Run from <step> in the same menu, or use Run from here on the step's own ⋯ menu.",
          detail:
            "The steps upstream are not sent again: their results and variables from the failed run are reused. The rerun appears as a new row marked Rerun of the run it reused.",
        },
        {
          title: "Export a run",
          instruction:
            `Open a finished run's ⋯ menu, in its row or in the run view header, and choose Export JUnit XML or Export HTML report. ${appName()} asks where to save the file.`,
          detail:
            "A pending or running run has no ⋯ menu; export and delete wait until the run has finished.",
        },
        {
          title: "Delete runs",
          instruction:
            "A finished run's ⋯ menu has Delete run for that run. Clear history above the list deletes every finished run in it. Both ask first and cannot be undone.",
          detail:
            "Runs still pending or running are kept, and a project keeps its own project runs separately.",
        },
        {
          title: "Understand run persistence and masking",
          instruction:
            "Know that each completed node is persisted through the run repository and every resolved secret value is scrubbed before persistence.",
          detail:
            "Run history stays on this machine (Git sync never commits it), and agents connected over MCP can read it. Page addresses are kept whole, query and fragment included, so a value a site put in an address itself — a sign-in code, a signed download link, a session id — is stored as it was: only your {{secrets.*}} values are masked. In the address of a request, a parameter named like a credential is hidden too. Agents read every address without its fragment and with the value of each query parameter named like a credential (such as access_token) withheld; other parameters stay readable. Report files leave the query out.",
        },
      ],
      example: {
        caption: "A failed run, its row in the Runs tab, and the rerun after the fix",
        language: "text",
        code: "Run  workflow \"Login flow\"  env: Staging\n  status: failed   duration: 1.2s\n  per node: status, http status code, duration, startedAt, completedAt\n  failed: Assertion (Assertion failed: 1/2 rules failed)\n  secrets: API_TOKEN . environment (resolved)\n\nRuns tab\n  Just now   failed   1.2s   1 node failed\n  ⋯  Export JUnit XML / Export HTML report / Delete run…\n\nAfter the fix\n  Run options > Rerun failed branches\n  Just now   passed   420ms   Rerun of 3f9a2c1",
      },
      expectedResult:
        "Nodes light up in execution order, each one reports its own status and payload, the run appears in the Runs tab with its own run view, and a rerun after a fix reruns only the failed steps and what follows them.",
      troubleshooting: [
        {
          title: "Run does nothing",
          instruction:
            "The main process may not be responsive. Quit and relaunch, then retry.",
        },
        {
          title: "A node is skipped unexpectedly",
          instruction:
            "An upstream assertion or condition routed the flow around it. Check the edges and the assertion's pass/fail handles.",
        },
        {
          title: "The response body is missing",
          instruction:
            "Only runs that produced a body store one, and large bodies live in a separate blob table read on demand. Re-run if the node did not execute.",
        },
        {
          title: "Rerun failed branches is disabled",
          instruction:
            "The Run options menu says No failed run to rerun. Run the workflow first, or choose Run from <step> in the same menu once a failed run exists.",
        },
        {
          title: "The export and delete items are missing",
          instruction:
            "The run has not finished. A pending or running run has no ⋯ menu; wait for it to end.",
        },
        {
          title: "A rerun lit only some nodes",
          instruction:
            "That is expected: the rerun records only the steps it ran. The others kept their results from the run it reused.",
        },
      ],
      relatedLessonIds: [
        "first-workflow",
        "visual-debugging",
        "assertions",
        "sse",
      ],
    },
    {
      id: "data-runs",
      chapterId: "debug-and-observe",
      title: "Run once per row of data",
      summary:
        "Run a workflow once per row of a CSV or JSON file, read each row as {{data.<column>}} or aw.data.get, watch the iteration badge, and read every iteration in the Runs tab.",
      outcome:
        "One workflow runs against every row of a data file, each iteration reports its own result, and a failed row does not stop the ones after it.",
      keywords: [
        "run with data",
        "data",
        "csv",
        "json",
        "data file",
        "iteration",
        "data-driven",
        "{{data.",
        "aw.data.get",
        "iteration-data",
        "apiweave run",
      ],
      durationMinutes: 5,
      prerequisites: [
        "A workflow that runs on its own.",
        "A CSV or JSON file with one row per iteration.",
      ],
      steps: [
        {
          title: "Prepare the data file",
          instruction:
            "For CSV, make the first row the column names and every other row one iteration. For JSON, write an array of objects; each object is one iteration and keeps its value types.",
          detail:
            "A file is read as JSON when its name ends in .json, and as CSV otherwise. A data set holds at most 10,000 rows, and the app reads files up to 5 MB.",
        },
        {
          title: "Start the run",
          instruction:
            "Click Run with data, the spreadsheet icon beside Run, whose tooltip reads Run with data… (CSV or JSON, once per row), then pick the file.",
          detail:
            "The workflow runs once per row, one iteration after another, against the environment the toolbar has selected. A failed iteration does not stop the next one.",
        },
        {
          title: "Read each row in a request",
          instruction:
            "Put {{data.<column>}} where the request needs the row's value, such as {{env.BASE_URL}}/users/{{data.user}}/orders/{{data.orderId}}. In a script, read the same row with aw.data.get(\"user\").",
          detail:
            "The column name is the CSV header or the JSON object's key, and names are case-sensitive. A column the row does not have stays as literal {{data.name}} text and is listed in the node's unresolved placeholders.",
        },
        {
          title: "Watch the iteration badge",
          instruction:
            "While a data run goes, the toolbar shows Iteration 3/10. When the last one ends, a notice reads Data run finished: 9 of 10 iterations passed.",
          detail:
            "Cancel stops the iteration in flight and the ones after it; iterations that already finished keep their results.",
        },
        {
          title: "Read every iteration",
          instruction:
            "Open the Runs tab. Each iteration is a row labelled Iteration 3/10, with its own timeline and its own JUnit or HTML report from the row's ⋯ menu.",
          detail:
            "Run history retention counts the whole data-driven run as one run, so a large data file does not push more earlier runs out of the list than a single run would.",
        },
        {
          title: "Run it in CI",
          instruction:
            "Run apiweave run with -d, such as apiweave run api.aweproject --env Staging -d users.csv. Add -n to use only the first rows, and --bail to stop at the first failed iteration.",
          detail:
            "The exit code is 1 when any iteration failed. The console report adds an Iterations row, and the JUnit and HTML reports have one suite per iteration.",
        },
      ],
      example: {
        caption: "A three-row CSV and the request that reads each row",
        language: "text",
        code: "# users.csv\nuser,orderId,note\nann,1001,\"first order, gift wrapped\"\nbob,1002,\ncleo,1003,fragile\n\n# GET request\n{{env.BASE_URL}}/users/{{data.user}}/orders/{{data.orderId}}\nHeader  X-Note: {{data.note}}",
      },
      expectedResult:
        "The workflow runs three times, the toolbar counts Iteration 1/3 through 3/3, each iteration appears in the Runs tab with its own result, and a failing row does not stop the next one.",
      troubleshooting: [
        {
          title: "A request sends literal {{data.user}}",
          instruction:
            "The column name differs from the header, names are case-sensitive, or the run was started with Run rather than Run with data.",
        },
        {
          title: "The app says a CSV row has the wrong number of fields",
          instruction:
            "That row is missing a comma or has an unquoted comma in a value. Quote values that contain commas.",
        },
        {
          title: "The file is refused",
          instruction:
            "It is larger than 5 MB or holds more than 10,000 rows. Split it into smaller files.",
        },
        {
          title: "Only some iterations ran",
          instruction:
            "The data run was cancelled, or in CI --bail stopped at a failed iteration.",
        },
      ],
      relatedLessonIds: [
        "runs-history",
        "variables-extractors",
        "placeholders-functions",
        "git-ci",
      ],
    },
    {
      id: "visual-debugging",
      chapterId: "debug-and-observe",
      title: "Visualize and debug a run",
      summary:
        "Run timeline and waterfall, branch durations, variable provenance, secret resolution confidence, and the run camera.",
      outcome:
        "You can see what ran in parallel, where time went, where a variable came from, and whether a secret resolved.",
      keywords: [
        "timeline",
        "waterfall",
        "gantt",
        "provenance",
        "trace",
        "variable source",
        "secret confidence",
        "camera",
        "minimap",
        "follow",
      ],
      durationMinutes: 6,
      prerequisites: ["At least one completed run of the workflow."],
      steps: [
        {
          title: "Open the run view",
          instruction:
            "Open the Runs tab and select a run. Its run view opens beside the canvas.",
        },
        {
          title: "Read the waterfall",
          instruction:
            "Each executed node gets one row with a bar positioned by its start time and sized by its duration, coloured by outcome: green passed, red failed, grey skipped.",
          detail:
            "Parallel branches overlap naturally, so you can see what ran concurrently and where a merge stalled waiting on a slow branch.",
        },
        {
          title: "Open a node's detail card",
          instruction:
            "Click a waterfall row to see its status, duration, start and finish times, HTTP status code, error message, and the secrets it referenced with their resolution status. The click also frames that node on the canvas.",
        },
        {
          title: "Read the summary header",
          instruction:
            "The top of the run view shows the run status, total duration, and a count of secret references.",
          detail:
            "Runs recorded before per-node timestamps existed degrade to duration-only bars with no horizontal placement.",
        },
        {
          title: "Trace a variable's provenance",
          instruction:
            "In the Variables panel, click the trace icon on a variable card to open the provenance modal. Produced by shows the node and extractor path; Consumed by lists every node that references {{variables.NAME}} and the fields that contain it.",
          detail:
            "A manually defined variable with no producer or consumer shows a Manual variable empty state.",
        },
        {
          title: "Read secret resolution confidence",
          instruction:
            "In the run view's detail card and the run-level Secrets used summary, read each badge: NAME · environment or NAME · workspace when resolved, NAME · missing when no scope declared it.",
          detail:
            "The value itself is never shown — only that a substitution happened and which scope won.",
        },
        {
          title: "Follow the run camera",
          instruction:
            "While a run executes, the camera smoothly follows the active branch. Zoom, pan or fit-view at any time to take over; the Resume follow pill at the top of the canvas hands control back.",
        },
        {
          title: "Use the minimap during a run",
          instruction:
            "Note that the minimap freezes while the camera is moving so the moving viewport does not smear it, and unfreezes the moment you take over.",
        },
      ],
      example: {
        caption: "Reading the timeline",
        language: "text",
        code: "run  status: failed   duration: 2.4s   secrets referenced: 2\n\nStart           |##\nGET /login      |###########           200   320ms   API_TOKEN . environment (resolved)\nAssertion       |             ##       fail  reason: template-unresolved\nPOST /orders    |               (skipped)\nEnd             |",
      },
      expectedResult:
        "The waterfall makes parallelism and the bottleneck visible, provenance names the exact node and path behind each variable, and the secret badges say which scope resolved each reference.",
      troubleshooting: [
        {
          title: "Timeline bars have no horizontal position",
          instruction:
            "The run predates per-node timestamps. Re-run the workflow to capture them.",
        },
        {
          title: "A variable shows no producer",
          instruction:
            "It was defined manually rather than by an extractor, or the producing node's extractor was removed.",
        },
        {
          title: "A secret badge reads missing",
          instruction:
            "No scope in the chain declares the key. Add it through the Secrets write flow on the environment or workspace scope.",
        },
      ],
      relatedLessonIds: ["runs-history", "variables-extractors", "secrets"],
    },
    {
      id: "load-runs",
      chapterId: "debug-and-observe",
      title: "Load runs",
      summary:
        "Run one workflow many times at once: iterations, concurrency, duration, ramp-up, thresholds, and the per-step latency report.",
      outcome:
        "You can check that an endpoint stays fast and correct under concurrent use, and fail a build when p95 latency or the error rate goes over a limit.",
      keywords: [
        "load",
        "load run",
        "load test",
        "performance",
        "concurrency",
        "latency",
        "p95",
        "percentiles",
        "throughput",
        "threshold",
        "ramp-up",
        "duration",
      ],
      durationMinutes: 6,
      prerequisites: [
        "A workflow that runs on its own and has no browser steps.",
      ],
      steps: [
        {
          title: "Open the Load run dialog",
          instruction:
            "Click the arrow beside Run to open Run options, then choose Load run….",
        },
        {
          title: "Set iterations and concurrency",
          instruction:
            "Under Load, set Iterations (the total runs to make, 100 by default) and Concurrency (the runs in flight at once, 10 by default).",
          detail:
            "Starting a load run raises the usual limit of 4 concurrent runs to at least this number, so iterations are not queued. Iterations go up to 100,000.",
        },
        {
          title: "Pace it",
          instruction:
            "Under Pacing, optionally set Duration (s) to stop starting runs after that long, and Ramp-up (s) to grow from 1 to full concurrency instead of starting a full batch.",
        },
        {
          title: "Add thresholds",
          instruction:
            "Under Pass criteria, write one threshold per line, such as p95<500 or errors<1%. A breach fails the load run.",
          detail:
            "Latency metrics are min, mean, p50, p90, p95, p99 and max in milliseconds; errors<1% is a rate and errors<5 a count of failed iterations; throughput>20 is executions per second. Each threshold is checked against every step.",
        },
        {
          title: "Feed it data",
          instruction:
            "Under Data, optionally choose a CSV or JSON file. Each iteration reads its row as {{data.<column>}}, and Iterations is set from the number of rows; with more iterations than rows, rows are reused in order.",
        },
        {
          title: "Start and read the result",
          instruction:
            "Click Start load run. The canvas follows the first iteration, and when the load run ends a notice says how it went and offers Save report, an HTML report with the latency table.",
          detail:
            "The result is kept until the app closes, for the last 20 load runs.",
        },
        {
          title: "Know what is kept",
          instruction:
            "Per step, a load run keeps the count, the error rate, latency min, mean, p50, p90, p95, p99 and max, the throughput, and the first failure. Every other iteration's results are folded into those numbers and dropped.",
          detail:
            "Each iteration still appears in the Runs tab, showing only its status and timing.",
        },
        {
          title: "Gate a build in CI",
          instruction:
            "Run apiweave run with --workflow, --concurrency and one of --iteration-count, --iteration-data or --duration. Add --ramp-up and one --threshold per gate; a breach exits 1.",
        },
      ],
      example: {
        caption: "The same load run in the app and in CI",
        language: "bash",
        code: '# App: Run options > Load run…\n#   Iterations 500   Concurrency 20   Ramp-up (s) 10\n#   Thresholds: p95<500\n#               errors<1%\n\napiweave run api.aweproject --workflow "Search" --env Staging \\\n  --concurrency 20 --iteration-count 500 --ramp-up 10s \\\n  --threshold "p95<500" --threshold "errors<1%" --reporter cli,html',
      },
      expectedResult:
        "The load run reports each step's latency percentiles, error rate and throughput, marks any breached threshold, and offers an HTML report; in CI a breach exits 1.",
      troubleshooting: [
        {
          title: "A load run cannot run a workflow with browser steps",
          instruction:
            "Load runs refuse browser steps, because each iteration would start a real browser. Run the workflow normally, or move the API calls into a workflow of their own.",
        },
        {
          title: "Latencies look too good",
          instruction:
            "The target may be caching: every iteration sends the same request unless it reads {{data.<column>}} or a dynamic function.",
        },
        {
          title: "Throughput is lower than expected",
          instruction:
            "The app or CI machine is the limit: a load run shares one process with its own request handling, so very high concurrency measures the client too.",
        },
      ],
      relatedLessonIds: ["runs-history", "visual-debugging", "git-ci"],
    },
    {
      id: "version-history",
      chapterId: "debug-and-observe",
      title: "Restore an earlier version of a workflow",
      summary:
        "Open a workflow's earlier versions, read what restoring one would change, restore it, and undo a restore the same way.",
      outcome:
        "You can bring a workflow back to an earlier state after a bad edit, an agent's change or an import, and undo the restore itself from the same list.",
      keywords: [
        "version history",
        "restore",
        "restore version",
        "earlier version",
        "revision",
        "snapshot",
        "undo",
        "bad save",
        "before agent",
        "before import",
        "ten minutes",
        "50 versions",
      ],
      durationMinutes: 5,
      prerequisites: [
        "A workflow that has been saved at least once.",
        "A change that replaced its content, such as a canvas save, an agent edit or an import.",
      ],
      steps: [
        {
          title: "Open the workflow's versions",
          instruction:
            "Click Version history on the canvas toolbar, the clock-on-a-page icon beside Runs. The Version history dialog lists this workflow's earlier versions, newest first.",
          detail:
            "This is not Settings > Workspace > Version history (git). That page is the workspace's git history; this dialog is a set of local snapshots of one workflow.",
        },
        {
          title: "Read a version",
          instruction:
            "Each row reads Before followed by what replaced it — Before canvas edits, Before agent Claude Code, Before import, Before restore or Before git sync — with the date and the node and edge counts.",
          detail:
            "A version is the workflow as it was just before that write. Versions stay on this computer and are never synced or exported.",
        },
        {
          title: "Know when versions are kept",
          instruction:
            "While you edit on the canvas, at most one version is kept every ten minutes. A change of writer is always snapshotted first: an agent, an import, a git sync or a restore keeps the state it replaces.",
          detail:
            "A save that changes nothing keeps no version. When the list is empty, the dialog says: A version is kept every few minutes while you edit, and before any agent, import or sync change. Each workflow keeps its newest 50 versions, none older than 90 days, and they are deleted with the workflow.",
        },
        {
          title: "Preview a restore",
          instruction:
            "Select a version. The dialog footer says what restoring it changes, such as Restoring it: 1 node added, 0 removed, 2 changed. Restore stays disabled until you pick one.",
          detail:
            "The counts compare the selected version's nodes with the workflow on the canvas now.",
        },
        {
          title: "Restore it",
          instruction:
            "Click Restore, then confirm Restore this version. The workflow's name, description, nodes, edges, variables, tags and node templates go back to that version.",
          detail:
            "Its project and selected environment stay as they are. Unsaved edits are saved first, so the restore keeps them as another version rather than losing them.",
        },
        {
          title: "Undo a restore the same way",
          instruction:
            "After a restore, open Version history again and choose the version labelled Before restore, then click Restore. That is the state the restore replaced.",
          detail:
            "A restore is checked against the revision the canvas is on. If the workflow changed elsewhere in the meantime, the restore is refused and nothing is overwritten.",
        },
        {
          title: "Tell the two histories apart",
          instruction:
            "Use this dialog to recover one workflow's content. Use Settings > Workspace > Version history (git) to browse commits of the whole workspace and sync it with a remote; neither replaces the other.",
          detail:
            "A workflow version is not a git commit, so it never appears in the workspace's commit list, and a git commit is not a version in this dialog.",
        },
      ],
      example: {
        caption: "What the Version history dialog shows",
        language: "text",
        code: "Toolbar   Version history\nList      Before canvas edits        12/13/2026, 1:20 PM   6 nodes · 5 edges\n          Before agent Claude Code   12/13/2026, 1:05 PM   5 nodes · 4 edges\nFooter    Restoring it: 1 node added, 0 removed, 2 changed.\nRestore   Restore this version?\n          Its current state is kept as a version, so you can restore it again.",
      },
      expectedResult:
        "The workflow is back to the chosen version, its project and environment are unchanged, and the state it replaced is itself in the list as Before restore.",
      troubleshooting: [
        {
          title: "The dialog says No earlier versions yet",
          instruction:
            "Nothing has replaced the workflow's content yet. Save a change, then reopen the dialog.",
        },
        {
          title: "An older version is not listed",
          instruction:
            "Each workflow keeps its newest 50 versions, none older than 90 days. A version older than either limit has been pruned.",
        },
        {
          title: "Restore is refused",
          instruction:
            "The workflow changed while you were looking. Load the latest version of the workflow, then reopen Version history and restore the version again.",
        },
        {
          title: "The project or environment did not change",
          instruction:
            "A version holds the workflow's content, not where it lives. Move the workflow or change its environment separately.",
        },
        {
          title: "The version is not in the workspace's git history",
          instruction:
            "That is expected: workflow versions are local snapshots, not commits. Use Settings > Workspace > Version history (git) for the git history.",
        },
      ],
      relatedLessonIds: ["runs-history", "git-track", "canvas", "embedded-agents"],
    },
  ],
};
