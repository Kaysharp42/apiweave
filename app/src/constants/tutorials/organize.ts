import type { TutorialChapter } from "../../types";
import { appName } from "@shared/utils/appName";

/**
 * Chapter 6 — Organize and reuse. Presets, projects, workflow JSON and
 * project export/import, and the two import surfaces.
 */
export const organizeChapter: TutorialChapter = {
  id: "organize",
  title: "Organize and reuse",
  summary:
    "Save reusable nodes, group workflows into projects, and bring work in or take it out.",
  lessons: [
    {
      id: "presets",
      chapterId: "organize",
      title: "Save and reuse node presets",
      summary:
        "Save a node's configuration to a workspace library, add it to any canvas, and manage the library.",
      outcome:
        "A standard auth header block or assertion set is one click or drag away in every workflow in the workspace.",
      keywords: [
        "preset",
        "node preset",
        "save as preset",
        "library",
        "reuse",
        "saved presets",
      ],
      durationMinutes: 5,
      prerequisites: ["A configured node on the canvas you want to reuse."],
      steps: [
        {
          title: "Save a node as a preset",
          instruction:
            "Configure the node until it works, then click the ⋯ button in the node's header and choose Save as preset. Name it and press Enter.",
          detail:
            "The prompt starts from the node's current label, so pressing Enter accepts something reasonable.",
        },
        {
          title: "Know which node types can be presets",
          instruction:
            "HTTP request, SSE stream, WebSocket, gRPC call, Browser step, Assertion, Delay, Merge and Call workflow nodes can become presets. Start, End, Note and Frame cannot: Start and End carry no configuration, and Note and Frame are canvas-only.",
        },
        {
          title: "Add a preset to a canvas",
          instruction:
            "Open the Add nodes panel and expand Saved presets. Drag a preset onto the canvas or click its row; either way it creates a normal node carrying the preset's configuration and name.",
          detail:
            "Presets are ordered by name and labelled with their node type; HTTP presets also show a method badge.",
        },
        {
          title: "Edit an added node freely",
          instruction:
            "Treat the added node as independent. Editing it does not change the preset, and editing the preset does not change nodes already added.",
        },
        {
          title: "Rename or delete a preset",
          instruction:
            "Hover or keyboard-focus a preset row in the palette. Use the pencil to rename (Enter saves, Escape or clicking away cancels) or the trash to delete.",
        },
        {
          title: "Know what a preset stores",
          instruction:
            "A preset holds its id, workspace, name, node type, config, a revision counter and timestamps — no position, no edges, no run history.",
          detail:
            "The config is canonicalised on write and validated against the node type it claims, so a preset can never hold a config its node type cannot load.",
        },
        {
          title: "Know where a preset lives",
          instruction:
            "A preset is stored in the workspace's database, and when the workspace is tracked in git it is also written to the repository as a preset file, so it travels with the workspace to every machine that syncs it. A workspace that is not tracked keeps its presets on this machine only.",
          detail:
            "{{secrets.NAME}} references in a preset stay references and resolve against each workflow's environment; a literal token typed into a header is stored literally in the database but withheld as <SECRET> in the repository copy.",
        },
      ],
      example: {
        caption: "The three ways to reuse, and how long each lasts",
        language: "text",
        code: "Preset                  SQLite, plus the workspace's git repository when tracked   survives restart   whole workspace, every machine that syncs it\nSwagger-imported group  React state in the window                                  session only       current window\nCopy/paste a node       sessionStorage                                             session only       current session",
      },
      expectedResult:
        "The preset appears immediately under Saved presets in the Add nodes panel and can be dragged or clicked into any workflow in the workspace.",
      troubleshooting: [
        {
          title: "The Saved presets section is missing",
          instruction:
            "The workspace has no presets yet, or the canvas has not resolved a workspace. Save one preset to make the section appear.",
        },
        {
          title: "Save as preset is absent from the menu",
          instruction:
            "The node is a Start or End node, which cannot be presets.",
        },
        {
          title: "A dropped preset's run is refused for an unset secret",
          instruction:
            "The preset kept the {{secrets.NAME}} reference but the newly selected environment does not declare that key. Add it on the right scope.",
        },
        {
          title: "A preset is missing on another machine",
          instruction:
            "The workspace there is not synced through git, or the preset has not been committed and pushed yet. Presets are written into the workspace repository, so sync the workspace on both machines.",
        },
      ],
      relatedLessonIds: ["http-requests", "call-workflow", "projects"],
    },
    {
      id: "projects",
      chapterId: "organize",
      title: "Projects: ordered runs and reports",
      summary:
        "Create a project, assign and order its workflows, set Enabled and Continue/Stop, then run the project against an environment and read its run cards.",
      outcome:
        "You can run a project's workflows in one saved order, read each result, and export the run as a report.",
      keywords: [
        "project",
        "run project",
        "project run",
        "bundle",
        "order",
        "reorder",
        "enabled",
        "continue on fail",
        "latest run",
        "run history",
        "junit",
        "html report",
        "environment",
        "group",
      ],
      durationMinutes: 7,
      prerequisites: ["At least one saved workflow."],
      steps: [
        {
          title: "Create a project",
          instruction:
            "Select Projects in the sidebar, then click New project in the sidebar header. In the Projects dialog, click New project, fill in Project name and the optional Description, pick a Project color, and click Create.",
        },
        {
          title: "Assign workflows",
          instruction:
            "Expand the project in the sidebar and use Assign to pick an existing workflow, or Add workflow to create one inside the project. On the project's page, the Workflows card offers Assign existing… and New workflow….",
          detail:
            "A workflow belongs to at most one project. The canvas ⋯ menu and the sidebar row's Move to project… dialog do the same move, and No project takes a workflow out.",
        },
        {
          title: "Order the workflows",
          instruction:
            "In the Projects dialog, click the numbered-list icon on the project's row (tooltip Manage workflow order). Drag the rows under Execution order (drag to reorder), then click Save order.",
          detail:
            "The drag only changes the list in memory. Save order writes it; Cancel discards the change. Adding and removing are different: picking a workflow under Add more workflows assigns it to the project at once and appends it to the order, and Remove takes it out of the project at once. Cancel does not undo either.",
        },
        {
          title: "Enable and disable rows",
          instruction:
            "Use each row's eye control to mark it Enabled or Disabled. A disabled workflow stays in the order but is skipped by a run and does not appear in the run's card.",
        },
        {
          title: "Choose Continue or Stop",
          instruction:
            "Use each row's Continue / Stop button. Continue lets the next workflow run after a failure; Stop ends the project run there and leaves the rest Skipped.",
          detail:
            "This is a per-row project setting, separate from the workflow's own Continue on failure setting, which governs nodes inside that workflow.",
        },
        {
          title: "Run the project",
          instruction:
            "Right-click the project in the sidebar and choose Open project, or click Open project in the row's hover strip. Pick the Environment every workflow runs against (No environment is allowed), then click Run project.",
          detail:
            "The enabled workflows run one at a time in the saved order. A workflow added after the order was saved runs last. If a workflow needs an unset environment variable or secret, the run is refused before anything is sent and the missing-inputs dialog says what to add.",
        },
        {
          title: "Read the latest run",
          instruction:
            "Watch the Latest run card: its status badge, the figures for Workflows, Passed, Failed and Duration, then one row per workflow with its duration and status. While it runs, Cancel stops the current workflow and skips the rest.",
        },
        {
          title: "Open a workflow's run",
          instruction:
            "Click Open run on a workflow's row. The workflow's canvas opens with its Runs tab on that run, where you can inspect nodes and output. A row that never started has no Open run button.",
        },
        {
          title: "Export a report, or show an earlier run",
          instruction:
            "When the run is finished, open Report on the Latest run card and choose JUnit XML or HTML report. The Run history card lists earlier runs; select one to show it as Earlier run, then export its report.",
          detail:
            "The report has one test suite per workflow in run order; a workflow that never ran is a skipped test case. The newest 50 finished project runs are kept per project.",
        },
      ],
      example: {
        caption: "A finished project run",
        language: "text",
        code: "Latest run                                      Failed\n  Nov 30, 2026, 11:00 · Staging\n  Workflows 4   Passed 2   Failed 1   Duration 4.1s\n  1  Auth         0.8s  Passed    Open run\n  2  Add to cart  1.2s  Passed    Open run\n  3  Pay          2.1s  Failed    Open run\n  4  Receipt       –     Skipped",
      },
      expectedResult:
        "Run project executes the enabled workflows in the saved order against the chosen environment, and the Latest run card and its report show each workflow's result.",
      troubleshooting: [
        {
          title: "The order reverted after a drag",
          instruction:
            "Drag-and-drop updates the list in memory only. Click Save order to persist it.",
        },
        {
          title: "Run project reports no enabled workflows",
          instruction:
            "Every row is disabled, or the project has no workflows. Enable a row in the Manage workflows view and click Save order.",
        },
        {
          title: "A run stopped after the first failure",
          instruction:
            "That row is set to Stop. Change it to Continue in the Manage workflows view and save the order if the later workflows should still run.",
        },
        {
          title: "A workflow did not run with the project",
          instruction:
            "Check that its row is not Disabled, and that the workflow is still in the project: one moved to another project leaves its row behind and is ignored. Pick it under Add more workflows in the Manage workflows view, which assigns it and appends it to the order.",
        },
        {
          title: "You cannot delete a project",
          instruction:
            "A project can only be deleted when it has no workflows. While any remain, the delete reports This project still has workflows. Move or remove them before deleting it; move them out with Move to project… and No project first.",
        },
        {
          title: "An earlier run is missing from Run history",
          instruction:
            "The project keeps the newest 50 finished project runs. Export a report before a run is pruned.",
        },
      ],
      relatedLessonIds: ["workspaces", "import-export", "presets"],
      destination: { label: "Go to Workflows", path: "workflows" },
    },
    {
      id: "import-export",
      chapterId: "organize",
      title: "Workflow JSON, the AI prompt and project export/import",
      summary:
        "The raw JSON editor and AI prompt, workflow and project export/import, references-only secrets, and dry-run validation.",
      outcome:
        "You can edit a workflow as JSON, copy a prompt that builds one, and move a workflow or a whole project without leaking secrets.",
      keywords: [
        "json editor",
        "ai prompt",
        "export",
        "import",
        "workflow export",
        "project bundle",
        "aweproject",
        "bundle",
        "dry run",
        "validate",
        "references only",
        "move",
      ],
      durationMinutes: 8,
      prerequisites: ["At least one workflow, and a project for the bundle flow."],
      steps: [
        {
          title: "Open the JSON editor",
          instruction:
            "Click JSON in the canvas toolbar (or JSON editor in the ⋯ menu), or press Ctrl+J. The Workflow editor opens on Edit JSON with the workflow's nodes, edges and variables.",
        },
        {
          title: "Edit and apply",
          instruction:
            "Make a targeted edit and click Apply. The editor validates against the workflow schema and reports field-level errors if the shape is wrong.",
          detail:
            "This is for precise edits the canvas does not expose directly; small edits are safer than large rewrites.",
        },
        {
          title: "Copy an AI prompt",
          instruction:
            "Switch the editor's view to AI prompt and click Copy. Tick Include current workflow JSON (for updating) first if the AI should see and change the existing nodes. Paste the prompt into your AI tool, then paste its answer into Edit JSON and click Apply.",
        },
        {
          title: "Export a single workflow",
          instruction:
            "Open the workflow row's menu in the sidebar on Export…, or click Export workflow in its hover strip. In Workflow export / import, tick Include referenced environment (if any) when the workflow's environment should travel with it, then click Download workflow bundle.",
        },
        {
          title: "Export a project as .aweproject",
          instruction:
            "With Projects selected, open the project row's menu on Export…, or click Export project in its hover strip. In Export project: <project name>, keep Include environments and click Download project bundle.",
          detail:
            "The bundle carries project metadata and workflow order, every attached workflow with its nodes, edges, variables and settings, the environments its workflows are saved with, and the secret references to re-create.",
        },
        {
          title: "Import a project",
          instruction:
            "With Projects selected, use Import → Project (.aweproject) in the sidebar header. Drop the file on Drag & drop project bundle or paste its JSON, choose Create new project or Import to existing project, click Validate, then Import project.",
        },
        {
          title: "Import a single workflow",
          instruction:
            "With Workflows selected, use Import → Workflow in the sidebar header. Upload or paste the bundle on the Import tab, keep Create missing environments from bundle ticked if it carries one, click Validate, then Import workflow. The workflow lands in the workspace in no project; Move to project… assigns it.",
        },
        {
          title: "Read the dry-run report",
          instruction:
            "Validate opens the Validation results card: Valid project bundle or the errors, the Workflows, Environments, Secrets and Missing secrets counts, and a warning for each secret not in the destination workspace or a schema version that differs from the one this app writes.",
          detail:
            "Imports always create new workflow records; existing workflows are not overwritten. Every referenced environment is created fresh, and an existing environment with the same name is not reused or merged.",
        },
        {
          title: "Re-create secrets locally",
          instruction:
            "After import, add each referenced secret through the write flow on the destination scope. Until then, a run that reads one is refused and the missing-inputs dialog names it.",
          detail:
            "The bundle carries references only: no secret values, no sealed ciphertext, no private keys. Each install derives its own keypair from its local keyfile, so shipping ciphertext would not help anyway.",
        },
      ],
      example: {
        caption: "The secret side of a bundle (trimmed to the relevant fields)",
        language: "json",
        code: "{\n  \"schemaVersion\": \"2.0\",\n  \"type\": \"aweproject\",\n  \"secretReferences\": [\n    { \"name\": \"API_KEY\", \"scopeType\": \"workspace\", \"scopeId\": \"ws_123\" }\n  ]\n}",
      },
      expectedResult:
        "The JSON editor round-trips a valid workflow, the AI prompt copies, and an exported project imports on another machine with its structure intact and a clear list of secrets to re-enter.",
      troubleshooting: [
        {
          title: "The JSON editor rejects an edit",
          instruction:
            "A missing comma or quote broke the structure. Use the validation feedback and apply smaller edits.",
        },
        {
          title: "Secrets are missing after import",
          instruction:
            "Bundles reference secret names and scopes but never values. Add each key on the destination scope through the write flow.",
        },
        {
          title: "An imported workflow's Call workflow node lost its target",
          instruction:
            "A single-workflow export keeps a Call workflow target only when that workflow already exists in this workspace; otherwise the target is cleared. Import the project that holds both workflows, or pick a target again in the node.",
        },
        {
          title: "An exported project has no environments",
          instruction:
            "Include environments was off, or its workflows had no environment selected when it was exported. Export again with Include environments ticked, or create the environment on the destination.",
        },
      ],
      relatedLessonIds: ["projects", "openapi", "curl-har", "secrets"],
    },
    {
      id: "openapi",
      chapterId: "organize",
      title: "Import from OpenAPI or Swagger",
      summary:
        "Environment-linked spec sync, both file-import surfaces, reusable request templates, supported versions, and refresh limits.",
      outcome:
        "You can turn a spec into reusable request templates and refresh them as the spec evolves.",
      keywords: [
        "openapi",
        "swagger",
        "spec",
        "import",
        "refresh",
        "check api",
        "templates",
        "endpoints",
        "preview",
        "base url",
      ],
      durationMinutes: 7,
      prerequisites: [
        "An environment (for the environment-linked path).",
        "A reachable spec URL or a local .json/.yaml file.",
      ],
      steps: [
        {
          title: "Pick a path",
          instruction:
            "Choose environment-linked sync when the API definition changes often and you want templates to stay in step. Choose one-time file import for a quick prototype or a spec that lives only on your machine.",
        },
        {
          title: "Pin the spec URL on an environment",
          instruction:
            "Open Settings → Environments, create or open an environment, and paste the spec URL into the Swagger doc URL field. Save.",
          detail:
            "Both a direct spec URL and a Swagger UI landing URL are accepted. Putting the URL on the environment lets you swap specs per stage without touching the canvas.",
        },
        {
          title: "Refresh from OpenAPI spec",
          instruction:
            "Open the workflow and select that environment in the toolbar. The importer fetches the document and adds a group labelled Swagger: <Environment Name> to the Add nodes panel. When the environment has a Swagger doc URL, the toolbar also shows Refresh from OpenAPI spec; click it to fetch the document again.",
          detail:
            "The group also refreshes when you open the workflow against that environment or switch to it. The button is hidden when the selected environment has no Swagger doc URL.",
        },
        {
          title: "Drag a template onto the canvas",
          instruction:
            "Open the Add nodes panel, find the Swagger group, and drag a template in. It arrives with the method, path, parameters and example body from the operation, using the document's first server as the base URL.",
          detail:
            "Placeholders like {{env.BASE_URL}} and {{secrets.API_KEY}} work in every field, so you can point the request at your own environment.",
        },
        {
          title: "Heed the Check the API warning",
          instruction:
            "When a refreshed spec no longer matches a node originally imported from it, a warning sign appears in the node's header (its tooltip reads Check the API). Click it to see the mismatch reason, the last refresh time, and the source URL.",
          detail:
            "A refresh never overwrites your edited body, headers or parameters. The warning is a drift signal; you decide how to reconcile it.",
        },
        {
          title: "Import a file into this workflow",
          instruction:
            "Click Import in the canvas toolbar (its tooltip reads Import nodes) to open Import to add nodes. Leave the OpenAPI tab selected, upload or paste a .json or .yaml document, leave Sanitize secrets on, and click Add to nodes.",
          detail:
            "The requests appear in Add nodes as OpenAPI requests and are saved with this workflow, so they are still there when you reopen it. There is no preview in this panel.",
        },
        {
          title: "Preview a file import from the sidebar",
          instruction:
            "Switch the sidebar to Workflows, click Import and choose OpenAPI. This dialog has Preview and the other import options. Base URL (server) and Filter by tags appear after a preview; Custom base URL, Sanitize sensitive headers, Add schema assertions and Palette group title are there once the file loads. Click Preview, and Preview again if you change a URL or tag, then Add to nodes.",
          detail:
            "This dialog accepts JSON only, while the canvas OpenAPI tab also accepts YAML. Its group belongs to this window and is not saved into a workflow.",
        },
        {
          title: "Know the supported versions and limits",
          instruction:
            "OpenAPI 3.0 and newer and Swagger 2.0 are supported; Swagger 1.0 is not. The spec must be reachable from the app's main process.",
        },
      ],
      example: {
        caption: "Accepted URL shapes",
        language: "text",
        code: "Direct spec URL:         https://api.example.com/v3/api-docs\nDirect spec URL:         https://api.example.com/swagger/v1/swagger.json\nSwagger UI landing URL:  https://api.example.com/swagger-ui/index.html",
      },
      expectedResult:
        "The Add nodes panel gains a Swagger group full of ready-to-drag request templates, and nodes that drifted from the spec are flagged with a Check the API warning sign.",
      troubleshooting: [
        {
          title: "Refresh from OpenAPI spec is missing from the toolbar",
          instruction:
            "The selected environment has no Swagger doc URL. Open Settings → Environments, paste the URL into the Swagger doc URL field, save, and select the environment again.",
        },
        {
          title: "Only some endpoints import from a multi-definition Swagger UI",
          instruction:
            "One definition failed while the others succeeded. Point the environment's URL at the failing definition's direct spec URL to isolate it.",
        },
        {
          title: "The sidebar import says OpenAPI spec contains no paths",
          instruction:
            "The document has no paths object with operations. Confirm the top-level openapi or swagger key and a paths object.",
        },
        {
          title: "The sidebar OpenAPI group is gone after a restart",
          instruction:
            "A sidebar Import OpenAPI group belongs to the window. Use the canvas Import panel, which saves the requests into the workflow.",
        },
      ],
      relatedLessonIds: ["environments", "http-requests", "curl-har"],
    },
    {
      id: "curl-har",
      chapterId: "organize",
      title: "Import cURL and HAR",
      summary:
        "Use the Import to add nodes tabs for OpenAPI, HAR, cURL and WSDL, find the sidebar dialogs that preview an import, and handle captured credentials.",
      outcome:
        "You can turn a copied cURL command, a browser HAR capture or a WSDL operation into request templates on the canvas.",
      keywords: [
        "curl",
        "har",
        "wsdl",
        "soap",
        "import",
        "capture",
        "browser",
        "devtools",
        "paste",
        "preview",
      ],
      durationMinutes: 6,
      prerequisites: [
        "A cURL command, a HAR file from your browser's network tab, or a WSDL document.",
      ],
      steps: [
        {
          title: "Open the import panel",
          instruction:
            "Click Import in the canvas toolbar (the tooltip reads Import nodes) to open Import to add nodes. The tabs are OpenAPI, HAR, cURL and WSDL. This panel has no preview: it parses your input when you click Add to nodes.",
        },
        {
          title: "Paste a cURL command",
          instruction:
            "Switch to the cURL tab and paste one or more commands into cURL commands; separate commands with && or a new line. Keep Sanitize secrets on.",
          detail:
            "The importer parses method, URL, headers, body and auth into request templates. The canvas cURL tab does not create a workflow.",
        },
        {
          title: "Import a HAR capture",
          instruction:
            "Switch to the HAR tab, upload a .har or .json file or paste it into Or paste HAR content, keep Sanitize secrets on, and click Add to nodes.",
        },
        {
          title: "Use a sidebar dialog when you want a preview",
          instruction:
            "In the sidebar's Workflows section, Import → HAR file shows the first requests with timings and takes a Palette group title. Import → cURL has Preview, Paste sample, a Destination workflow and Import as workflow, which creates a new workflow or appends to one.",
          detail:
            "The sidebar groups belong to this window. The canvas panel saves its templates into the workflow.",
        },
        {
          title: "Add to nodes",
          instruction:
            "Click Add to nodes. The requests appear in Add nodes as cURL requests or HAR requests, and are saved with this workflow; after you reopen it they are under Workflow templates. Drag the ones you want onto the canvas.",
        },
        {
          title: "Add a WSDL operation",
          instruction:
            "Switch to the WSDL tab, upload a .wsdl or .xml file or paste a WSDL 1.1 document into WSDL, and click Add to nodes. Each SOAP operation becomes one POST node in the WSDL operations group.",
        },
        {
          title: "Scrub captured credentials",
          instruction:
            "Before sharing a workflow or export that came from a HAR or cURL capture, replace literal tokens and cookies with {{secrets.NAME}} references.",
          detail:
            "The JSON editor's AI prompt copy redacts credential-shaped values, but a literal token stored in a node is stored in the same database as the workflow — treat it like a workflow node, no better or worse.",
        },
      ],
      example: {
        caption: "A cURL command the importer understands",
        language: "bash",
        code: "curl --request POST https://api.example.com/login \\\n  --header 'Content-Type: application/json' \\\n  --data '{\"user\":\"demo\",\"pass\":\"{{secrets.DEMO_PASS}}\"}'",
      },
      expectedResult:
        "The pasted requests appear as a cURL requests or HAR requests group and are saved as templates on the workflow; a WSDL adds one POST template per SOAP operation.",
      troubleshooting: [
        {
          title: "The paste produces no requests",
          instruction:
            "Check that each command starts with curl and that multiple commands are separated by && or a new line.",
        },
        {
          title: "A HAR import shows unexpected requests",
          instruction:
            "A HAR captures every request the page made. Drag only the rows you need onto the canvas; the rest stay in the palette group.",
        },
        {
          title: "A captured token ended up as a literal",
          instruction:
            "Replace it with a {{secrets.NAME}} reference and store the value through the Secrets write flow.",
        },
        {
          title: "Add to nodes says Please paste curl command(s)",
          instruction:
            "The cURL tab is empty. Paste at least one command into cURL commands before adding.",
        },
        {
          title: "A HAR or cURL group is gone after a restart",
          instruction:
            "A group from the sidebar Import menu belongs to the window. Use Import to add nodes, which saves the templates into the workflow.",
        },
      ],
      relatedLessonIds: ["http-requests", "openapi", "secrets", "import-export"],
    },
    {
      id: "postman-import",
      chapterId: "organize",
      title: "Import a Postman collection",
      summary:
        `Bring a Collection v2.1 and its environment into ${appName()} as a project, preview what becomes what, and create the secrets the import does not carry.`,
      outcome:
        `You can turn a Postman collection into an ${appName()} project whose requests, folders, variables and checks survived the move.`,
      keywords: [
        "postman",
        "collection",
        "import",
        "migrate",
        "environment",
        "secrets",
        "folder",
        "collection v2.1",
      ],
      durationMinutes: 6,
      prerequisites: [
        "A collection exported from Postman as Collection v2.1, and optionally its environment.",
        `An ${appName()} workspace to import into.`,
      ],
      steps: [
        {
          title: "Export the collection from Postman",
          instruction:
            "In Postman, open the collection's ⋯ menu and choose Export → Collection v2.1. Version 1 and version 2.0 files are refused with a message asking you to re-export.",
          detail:
            "Export the environment separately from its own ⋯ menu if the collection reads environment variables.",
        },
        {
          title: "Open the Postman import",
          instruction:
            "Switch the sidebar to Projects, click Import and choose Postman. The Import Postman collection dialog opens on the Postman tab.",
        },
        {
          title: "Pick the collection and environment",
          instruction:
            "Choose the collection file in Postman collection (v2.1), and the environment file in Postman environment (optional) if you have one. The Project name fills from the collection after the preview and can be edited before the import.",
        },
        {
          title: "Choose the workflow shape",
          instruction:
            "Leave One workflow per request (instead of one per folder) off to get one workflow per folder, or turn it on to get one workflow per request. Changing it clears the current preview.",
          detail:
            "Top-level requests become one workflow named after the collection. A folder becomes a workflow named with its path, such as Orders / Admin, chained Start → its requests in Postman order → End.",
        },
        {
          title: "Read the preview",
          instruction:
            "Click Preview. Nothing is written. The preview lists every workflow and its request count, the environment and its variable count when one will be created, a Secrets to create card when the collection has credentials, and any warnings about what did not convert.",
          detail:
            "Credential values are never imported. Each credential literal or credential-reading variable becomes a {{secrets.NAME}} reference, and Secrets to create names the secret you must add.",
        },
        {
          title: "Import the project",
          instruction:
            `Click Import as new project. The button is disabled until a preview exists. ${appName()} creates a new project and its workflows, plus the Postman: <name> environment when the collection defines variables or you supply an environment file, and selects that environment on every imported workflow.`,
          detail:
            "The import is one transaction: it lands whole or not at all. Saved responses are not imported. A binary body or form-data file field is skipped with a warning, and a script that cannot be converted is kept in a Postman scripts note.",
        },
        {
          title: "Create the listed secrets and run it",
          instruction:
            "Create each name from Secrets to create in the workspace secret store with the value it had in Postman. Open the new project, open a workflow, and click Run. Requests run in Postman order, and the Postman: <name> environment supplies the collection's variables.",
          detail:
            "Variables do not pass between workflows. A token a login request stores is visible only inside the workflow that extracted it, so keep a login and the requests that need it in one folder or connect them with a Call workflow node.",
        },
      ],
      example: {
        caption: "A collection that becomes a project with two workflows",
        language: "json",
        code: "{\n  \"info\": {\n    \"name\": \"Shop API\",\n    \"schema\": \"https://schema.getpostman.com/json/collection/v2.1.0/collection.json\"\n  },\n  \"variable\": [{ \"key\": \"baseUrl\", \"value\": \"https://api.example.test\" }],\n  \"item\": [\n    {\n      \"name\": \"Health\",\n      \"request\": { \"method\": \"GET\", \"url\": \"{{baseUrl}}/health\" }\n    },\n    {\n      \"name\": \"Orders\",\n      \"item\": [\n        {\n          \"name\": \"List orders\",\n          \"request\": { \"method\": \"GET\", \"url\": \"{{baseUrl}}/orders\" }\n        }\n      ]\n    }\n  ]\n}",
      },
      expectedResult:
        "The sidebar lists a new project named after the collection. Health and List orders are HTTP request nodes in the Shop API and Orders workflows, and the Postman: Shop API environment supplies {{env.baseUrl}}.",
      troubleshooting: [
        {
          title: "The import says the collection is v1 or v2.0",
          instruction:
            "Re-export the collection from Postman as Collection v2.1.",
        },
        {
          title: "Import as new project is disabled",
          instruction:
            "Click Preview first. The import button stays disabled until a preview has been produced.",
        },
        {
          title: "A request returns 401 after the import",
          instruction:
            "Create the secrets listed in Secrets to create with the values from Postman, then run the workflow again.",
        },
        {
          title: "A token set by a login request is empty later",
          instruction:
            "The token lives in the workflow that extracted it. Keep the login and the requests that read it in one folder, or connect the workflows with a Call workflow node.",
        },
        {
          title: "A form-data file field is missing",
          instruction:
            "File fields are skipped with a warning. Open the request node and add the file on the node.",
        },
        {
          title: "A Postman test script did not run",
          instruction:
            "Scripts are not converted. Status checks and simple response-variable writes become Expected status and extractors; anything else is kept in a Postman scripts note for you to rebuild as assertions or scripts.",
        },
      ],
      relatedLessonIds: ["projects", "import-export", "openapi", "secrets"],
    },
  ],
};
