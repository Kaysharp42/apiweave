import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js"
import { MCP_GUIDES } from "./guide"

/**
 * The agent-facing MCP tool surface — an explicit whitelist over the IPC handler
 * registry, NOT an auto-expose-everything. Each entry names a `{domain}.{action}`
 * that already exists as an IPC handler; the bridge (`bridge.ts`) turns each into
 * an MCP tool named `${domain}_${action}` that dispatches through the same router,
 * so parity and secret-safety are inherited from the service path (reads return
 * refs + metadata only, never plaintext).
 *
 * Deliberately EXCLUDED (documented so the whitelist test can assert their absence):
 *  - `secrets.set`, `secrets.delete`, `secrets.duplicate`, `secrets.moveToScope` — keystore
 *    mutations; the MCP secret surface is read-only metadata (`list`, `resolve`).
 *    Duplicate/move carry sealed BYTES between scopes, so
 *    exposing them would let an agent re-home a credential it is not allowed to read.
 *  - `runs.report`, `projects.runReport` — a whole JUnit or HTML report as one
 *    unbounded string for the renderer to save; an agent reads the same facts,
 *    bounded, through `runs_get`, `runs_getNodeResult` and `projects_getRun`.
 *  - `runs.createIterations` — the renderer's "Run with data…": a background
 *    run per row. An agent runs a data set one row per `runs_create` (`data`),
 *    and waits on each, so every iteration gets its own approval and summary.
 *  - `runs.createLoad`, `runs.loadResult`, `runs.loadReport` — a load run is
 *    the workflow fanned out as up to thousands of real requests in parallel;
 *    the user starts it (Run options → Load run…, or the CLI's
 *    `--concurrency`) and an agent never does. `createLoad` also does not
 *    thread `context.agent` (unlike `runs.create`), so whitelisting it as-is
 *    would skip the secret-approval gate entirely.
 *  - `runs.acceptSnapshot` — overwrites a `matchesSnapshot` baseline with a
 *    caller-supplied value, and an agent has only ever seen the response
 *    through redacted, truncated previews, so any value it could send is not
 *    the real one. Accepting a changed snapshot is the user's call: Accept
 *    snapshot in the run inspector, or the CLI's `--update-snapshots`.
 *  - `runs.delete`, `runs.clearHistory` — irreversible deletion of run
 *    history; the user's call from the Runs tab, never an agent's.
 *  - `runs.getArtifact` — a screenshot as a base64 string in JSON text. An
 *    agent gets a browser step's screenshot from `runs_getNodeResult`
 *    (`screenshot: true`) as MCP image content, and `browser_inspect` the
 *    same way; both images are capped and painted over where they are taken.
 *  - `runs.listByWorkflow`, `runs.listByWorkspace`, `runs.getLatest`,
 *    `runs.getLatestFailed` (phase 6) — superseded by `runs.history`, which already
 *    filters by workspace/workflow/status with newest-first keyset pagination: the
 *    latest run is `history` with `workflowId` and `limit: 1`, the latest failure
 *    adds `status: "failed"`. The IPC handlers stay for the renderer and the
 *    debug-context service; they are just no longer separate agent tools.
 *  - `projects.listWorkflows` (phase 6) — returned an unbounded full-workflow
 *    array; superseded by `workflows.search` with `collectionId`, which pages
 *    graph-free summaries. The IPC handler stays for the renderer's project page.
 *  - `workflows.getRevision`, `workflows.restoreRevision` — an earlier version's
 *    whole graph (no MCP read redacts it like `workflows_get` does), and a write
 *    that replaces the workflow with it. Version history is the user's: an agent
 *    lists revisions (`workflows_listRevisions`) and points the user at it.
 *  - `projects.addWorkflow` (phase 6) — a project-centric duplicate of
 *    `workflows.attachToCollection`, which attaches AND detaches (nullable
 *    `collectionId`) in one workflow-centric tool. The IPC handler stays for
 *    the renderer's project flows.
 *  - `workflows.update` — whole-graph replace, superseded for agents by
 *    `workflows_patch` (subset change by id, including name/description/tags/browser)
 *    plus `workflows_create`; project and environment have their own write
 *    tools. Every copy of it also re-advertised the node union. The IPC
 *    handler stays: it is the renderer's save path.
 *  - `guides.list` — removed outright: `server_info` already lists every guide,
 *    and `guides_get` reads one for clients without resources.
 *  - Import surface — the import handlers DO live on this registry, under the
 *    `workflows`/`projects` domains. The two parse-only ones are exposed as
 *    read tools (`workflows.importOpenapi`, `workflows.importWsdl`: spec/WSDL
 *    text in, node templates out; they write no row, touch no file and fetch
 *    nothing). The rest stay renderer-only, each for a reason:
 *    - `workflows.importOpenapiUrl` — fetches remote URLs (page → config →
 *      spec discovery, up to 16 GETs). An agent reads the spec file itself;
 *      the bridge must not become an egress proxy.
 *    - `workflows.importCurl` — its default mode writes a workflow (or merges
 *      into one) outside the workflows_create/patch contract; its parseOnly
 *      mode is one plain request an agent can author via workflows_nodeSchema.
 *    - `workflows.importHar` — a browser capture can span every domain the
 *      user visited, and the parse carries no contract data (no
 *      responseSchemas); the renderer's import dialog is its committed path.
 *    - `projects.previewPostman`, `projects.importPostman` — a whole project
 *      (workflows + environments) written in one transaction from untyped
 *      collection JSON; the import dialog previews and the user commits.
 *    - `workflows.import`, `workflows.export`, `workflows.dryRun` — the
 *      single-workflow bundle trio behind the Import/Export dialogs. An agent
 *      authors through the typed workflows_create/patch and shares a whole
 *      project with projects_export/projects_import; a `.aweproject` bundle is
 *      a file artifact, not an authoring input.
 *    - `workflows.saveTemplates` — writes the renderer palette's node-template
 *      list; `nodePresets_create` is the agent surface for reusable configs.
 *    No webhook handlers exist on the router at all — there is nothing to
 *    exclude under that name.
 */
export interface McpToolSpec {
  readonly domain: string
  readonly action: string
  /** Stable public MCP name. Defaults to `${domain}_${action}`. */
  readonly name?: string
  readonly intent: "read" | "write"
  readonly destructive?: boolean
  readonly idempotent?: boolean
  readonly openWorld?: boolean
  /** Apply a compact MCP DTO after the shared IPC response sanitizer. */
  readonly resultProjection?: "run" | "workflowWrite" | "workflowSearch" | "workflowGet" | "runHistory"
  /** The result's `screenshot` field, when present, is sent as MCP image content instead of JSON text. */
  readonly imageResult?: boolean
  /**
   * Run `workflows.diagnose` on the written workflow and return the compact report
   * alongside the compact write result. Set on every tool that writes a graph: a graph with a
   * missing edge handle or an unaddressable assertion path saves cleanly and
   * only misbehaves at run time, so without this the cheapest way for an agent
   * to discover the mistake is to fire real HTTP requests at someone's API.
   */
  readonly diagnoseAfterWrite?: boolean
  /**
   * Advertise `_meta: {"anthropic/alwaysLoad": true}` so Claude Code loads the
   * tool up front instead of deferring it behind tool search. Only for the few
   * tools nearly every session calls, and only while their schemas stay small:
   * an always-loaded tool's whole input schema is paid on every session.
   */
  readonly alwaysLoad?: boolean
  /**
   * Surfaced to the LLM via `tools/list` — the one thing the IPC registry
   * lacks. Lead with the words an agent would search for: Claude Code's tool
   * search reads only the start of each description.
   */
  readonly description: string
}

/** A project is a collection underneath; its id is `collectionId`, and the run tools name that same id `projectId`. */
const PROJECT_ID_NOTE =
  "A project's id is its `collectionId`; projects_run, projects_listRuns and projects_export call that same id `projectId`."

function tool(
  domain: string,
  action: string,
  intent: McpToolSpec["intent"],
  description: string,
  options: Omit<McpToolSpec, "domain" | "action" | "intent" | "description"> = {},
): McpToolSpec {
  return { domain, action, intent, description, ...options }
}

export const MCP_TOOLS: readonly McpToolSpec[] = [
  // Workspaces
  tool("workspaces", "list", "read", "List all workspaces."),
  tool("workspaces", "get", "read", "Get a workspace by id."),
  tool("workspaces", "create", "write", "Create a workspace. The app then offers the user to create a git repository for it — an agent cannot create one itself, so mention that option when you create a workspace."),
  tool("workspaces", "update", "write", "Update a workspace's name or settings.", { idempotent: true }),
  tool("workspaces", "delete", "write", "Delete a workspace and its contents.", { destructive: true, idempotent: true }),
  tool("workspaces", "map", "read", "Workspace map: every workflow's endpoints (METHOD /path), variables produced and consumed, env and secret reference names, sub-workflow calls and last run status, paged. Names and path templates only, never values. Orient here in an unfamiliar workspace."),

  // Branches — the only git an agent reaches. Discarding, connecting a
  // repository, choosing an account and turning version history on or off stay
  // with the user.
  tool("branches", "status", "read", "Branches of a workspace: the open one, the main one, the others (merged marks work already on main) and what the open branch changes against main, the secrets it needs and upgradesBase (older APIWeave builds cannot open main after a merge). Tell the user both before merging. tracked:false means the workspace has no version history."),
  tool("branches", "use", "write", "Open a branch of a workspace by name, creating it when it does not exist, from the branch you work on (the open one, unless the workspace has moved since) or from `from`. When you are on another feature branch and the user did not ask to build on it, pass the main branch as `from`. Asked to test a feature that is on a code branch, call this with the code branch's name before anything else. The result's `branch` is the one now open, as the remote spells it. Refused while a run or recording is in progress, another agent is in the middle of a change, or a merge waits.", { idempotent: true }),
  tool("branches", "merge", "write", "Merge the open branch into main, updating it from main first; main is open afterwards. Only when the user asks, normally once the code branch is merged, after telling them upgradesBase and secrets from branches_status. merged:false with conflicts: call again with picks, or cancel: true; ask the user before cancelling or replacing a pick on a merge you did not start. merged:false with pullRequestUrl: main is protected. branch, when given, must be the open one. deleteBranch removes the merged branch. The result lists secrets, changed files and upgradesBase (older APIWeave builds cannot open main afterwards): tell the user."),
  tool("branches", "delete", "write", "Delete a branch whose work is already on main. It deletes the copy on the remote too, so only when the user asks. One with unmerged work is refused: only the user can delete it.", { destructive: true }),

  // Workflows — discovery is graph-free summaries (workflows_search), never full
  // graphs; structure reads are outline/node views (workflows_get). The raw
  // `workflows.list` IPC stays for the renderer's workspace tab but is not an
  // agent tool: finding a workflow must not transfer every graph.
  tool("workflows", "search", "read", "Find workflows by name, project (collectionId) or tags. Returns graph-free summaries — workflowId, rev, project, node/edge counts — never configs or graphs. A description longer than 160 characters is cut and marked descriptionTruncated: true; workflows_get returns it whole. Searches project-attached workflows too unless collectionId narrows to one project. Start here before reading or editing a workflow.", { resultProjection: "workflowSearch", alwaysLoad: true }),
  tool("workflows", "get", "read", "Read a workflow's structure or node configs. view outline (the default): node ids/types/labels and edges, no configs, paged with nextNodeCursor — nodeCount/edgeCount describe the whole graph and omittedNodeCount/omittedEdgeCount what the page leaves out. view nodes with nodeIds: full configs of up to 50 nodes plus incident edges, without canvas positions (a patch keeps a node's stored position). view full: the whole graph, refused above 64 KiB. Partial views are marked partial:true, and their edges omit a sourceHandle, targetHandle or label that is not set. Credential values come back as `<SECRET>`; `{{secrets.NAME}}` references stay verbatim.", { resultProjection: "workflowGet", alwaysLoad: true }),
  tool("workflows", "searchNodes", "read", "Find nodes by route, label, type or reference, in one workflow or — workflowId omitted — the whole workspace. query: literal substring of nodeId, label, type, method, URL path or extractor name. ref: nodes using {{variables.x}}, {{env.X}} or {{secrets.X}}, marked produces or consumes. Matches carry method and urlPath; values are never inspected or returned."),
  tool("workflows", "diagnose", "read", "Check a stored workflow statically — topology, assertion paths, edge handles, variable provenance — and, with a `runId`, correlate a past run's failures. Sends no HTTP and changes nothing: find graph mistakes here, not with a live run. Codes are explained in `apiweave://guide/diagnostics`.", { name: "workflow_diagnose" }),
  tool("workflows", "debugContext", "read", "Debug a failed run in one bounded read: workflow rev; the chosen run (runId — with a workflowId it must belong to that workflow, and without one the run's own workflow is debugged; no runId selects the workflow's latest failed — the choice is stated in runSelection); failed/blocked nodes with run-correlated diagnosis; configs of up to 5 failed nodes plus their nearest dependencies and incident edges; unresolved placeholders; environment key presence; secret names and resolution metadata (never values); truncated error evidence with runs_getNodeResult selectors. A failed browser step also carries its action, page URL/title, expected and actual values, hasScreenshot and the opening of its masked ARIA snapshot — scoped to the open dialog or main landmark when the page has one (ariaSnapshotScope), truncated with the scoped size stated. A failed Call workflow node carries its called workflow's child runIds — read one with runs_getNodeResult to see which step inside it failed. Held to 32 KiB: overflow moves to omittedNodeIds/nextReads, counts still cover every failure. `workflowRev` is the workflow `rev` the run executed — comparable with workflows_get's `rev` — and graphCorrelation says whether that is the current revision (current, stale or unknown).", { alwaysLoad: true }),
  tool("assertions", "suggest", "read", "Suggest assertion rules from one stored HTTP result — the reliable way to get paths right, since they come from a response that actually happened. Returns candidates with stable ids, rules and overfit warnings, plus the workflow's current `rev` for assertion_apply's expectedRevision. Needs a completed run of that node; before one exists, write rules by hand and check them with assertion_validate. Never modifies the workflow.", { name: "assertion_suggest" }),
  tool("assertions", "validate", "read", "Validate assertion rules and preview them in plain language, with per-rule issues, without changing the workflow. For previews, evidence checks against a runId, or user approval. Canonicalizes what it accepts (a `prev` path gains its `response.` prefix, array indexes use [0]): pass the returned `rules` to assertion_apply.", { name: "assertion_validate" }),
  tool("assertions", "apply", "write", "Apply assertion rules to one existing assertion node, when `expectedRevision` still matches the workflow's `rev`. Validates shape itself — a separate assertion_validate is only for previews or approval; pass runId to also check rules against stored run evidence. Array paths use [0] (response.body.items[0].id).", { name: "assertion_apply", resultProjection: "workflowWrite", diagnoseAfterWrite: true }),
  tool("grpc", "discover", "read", "List the services, methods and request skeletons of a gRPC server (`schemaSource: \"reflection\"`, literal `target` host:port, the server must expose reflection) or of inline .proto files (`schemaSource: \"proto\"`, `protoFiles` as path-to-content). Read-only: it sends no call, only a reflection query. Use it before writing a `grpc` node.", { openWorld: true }),
  tool("guides", "get", "read", `Read an authoring guide by slug (${MCP_GUIDES.map((guide) => guide.slug).join(", ")}) — the same text as its apiweave://guide/ resource, for clients that cannot read resources.`),
  tool("workflows", "nodeSchema", "read", "Node config schema: the JSON Schema of one node type's config (http-request, sse, assertion, …), plus what the type does and its edge handles. The write tools advertise config as an open object, so read this before writing a node type you have not used here. Every node also takes `label`, the canvas display name — set it on every node you add; a new browser node without one is named after its action."),
  tool("workflows", "importOpenapi", "read", "Parse an OpenAPI or Swagger document (JSON or YAML text, never a URL) into node templates without saving anything: every operation becomes an http-request node carrying url, example body, openapiMeta and responseSchemas (JSON Schema per documented status — the contract check defaults to fail on a node with openapiMeta). Read the spec file yourself, then pass the returned nodes and edges to workflows_create, or upsertNodes/upsertEdges on workflows_patch. baseUrl overrides the spec's first server, tagFilter keeps only operations with those tags, sanitize (default true) withholds credential-shaped header examples, schemaAssertions (default true) fills responseSchemas. An unparseable or pathless spec is a validation error."),
  tool("workflows", "importWsdl", "read", "Parse a WSDL 1.1 document (text) into node templates without saving anything: every SOAP operation becomes an http-request node that posts a generated envelope (bodyType soap, the binding's soapAction and version) to the address its port declares. Read the WSDL file yourself — external wsdl:import/xsd:import documents are never fetched — then pass the returned nodes and edges to workflows_create, or upsertNodes/upsertEdges on workflows_patch. endpointUrl overrides the declared address, forceHttps upgrades http:// to https://. A document that is not a WSDL 1.1 with a callable operation is a validation error."),
  tool("workflows", "create", "write", "Create a workflow from nodes, edges and variables. Call workflows_nodeSchema for a node type's config fields; a bad config is rejected with its node's index in the error path. Name each node with `label` — the canvas name; a browser node without one is named after its action. Check the returned diagnosis before running. A `workflow` node runs another workflow in the same workspace as one step. Does not arrange the canvas. If you add, remove, rewire or regroup steps, call `workflows_layout` once after your last edit. First graph here? Read `apiweave://guide/workflow-authoring`.", { diagnoseAfterWrite: true, resultProjection: "workflowWrite" }),
  tool("workflows", "patch", "write", "Edit or rename a workflow by id: upsertNodes, upsertEdges, removeNodeIds, removeEdgeIds, setVariables/unsetVariables, and name, description, tags or browser settings. Pass expectedRevision from the rev you last read to reject stale edits. Insert a node and rewire it in ONE patch — the new node, old edge removals and replacement edges together — so the saved branch stays connected. Existing nodes merge recursively, but a merge cannot remove keys — to replace a node's config (e.g. change a browser step's locator kind or action), put its nodeId in removeNodeIds and upsert it with its full config in the same call; its edges are kept. New nodes need type, complete config and a `label` (the canvas name; a browser node without one is named after its action): call workflows_nodeSchema for a type's config fields. `parentId` moves a node into a group (null takes it out). Returns touched ids and one diagnosis. Does not arrange the canvas. If you add, remove, rewire or regroup steps, call `workflows_layout` once after your last edit.", { idempotent: true, diagnoseAfterWrite: true, resultProjection: "workflowWrite", alwaysLoad: true }),
  tool("workflows", "layout", "write", "Required once, after your last edit to a workflow's steps or edges; not between edits. `type`: rows (reads like a page), map (named chapters, folded) or line. Name map chapters with `chapters`. Changes nothing that runs.", { idempotent: true, diagnoseAfterWrite: true, resultProjection: "workflowWrite" }),
  tool("workflows", "delete", "write", "Delete a workflow.", { destructive: true, idempotent: true }),
  tool("workflows", "listRevisions", "read", "List a workflow's earlier versions, newest first: when each was kept, its node/edge counts, and the write it preceded (`canvas`, `agent:<name>`, `git`, `import`, `restore`). The workflow as it was before your edits is always kept (consecutive writes from you within ten minutes share one version), so a bad edit can be undone — the user restores a version from Version history in APIWeave; there is no restore tool. Metadata only, never content."),
  tool("workflows", "duplicate", "write", "Copy a workflow in place as \"<name> (copy)\" (\"(copy 2)\" when taken), in the same workspace and project, then edit the copy with workflows_patch. Graph, variables, tags, selected environment and node templates are copied exactly as stored — including credential values that workflows_get shows as `<SECRET>`, which a read-then-create could not carry over. Run history, version history and snapshot baselines are not copied; the copy needs its own run approval. Calling it twice makes two copies. Returns the copy's workflowId.", { diagnoseAfterWrite: true, resultProjection: "workflowWrite" }),
  tool("workflows", "attachToCollection", "write", "Attach a workflow to a project, or detach it with collectionId null — the project-membership write.", { idempotent: true, diagnoseAfterWrite: true, resultProjection: "workflowWrite" }),
  tool("workflows", "reorder", "write", "Reorder the workflows of a workspace that are in no project, as the sidebar lists them. Name only the ones to move to the top; the others follow as they were. Returns the whole order. For the workflows of a project use projects_reorderWorkflows.", { idempotent: true }),
  tool("workflows", "setEnvironment", "write", "Set or clear the environment a workflow runs against.", { idempotent: true, diagnoseAfterWrite: true, resultProjection: "workflowWrite" }),
  tool("workflows", "moveToWorkspace", "write", "Move a workflow into another workspace, optionally attaching it to a project there (`targetCollectionId`, or null for unassigned). Its selected environment is cleared and any `workflow` node targeting a workflow left behind loses that target — references resolve within a workspace, so they cannot follow. Confirm with the user before calling: moving it back recovers none of this.", { destructive: true, diagnoseAfterWrite: true, resultProjection: "workflowWrite" }),

  // Projects — membership reads/writes go through the workflow tools:
  // `workflows_search` with `collectionId` lists what a project contains as paged
  // summaries, and `workflows_attachToCollection` attaches/detaches. The
  // project-centric IPC handlers stay for the renderer; they are not agent tools.
  tool("projects", "list", "read", `List projects in a workspace. ${PROJECT_ID_NOTE}`),
  tool("projects", "get", "read", `Get a project by id. ${PROJECT_ID_NOTE}`),
  tool("projects", "create", "write", `Create a project. ${PROJECT_ID_NOTE}`),
  tool("projects", "update", "write", `Rename a project, or change its description or color. To order its workflows use projects_reorderWorkflows. ${PROJECT_ID_NOTE}`, { idempotent: true }),
  tool("projects", "reorder", "write", "Reorder the projects of a workspace: the order the sidebar and projects_list show them in. Name only the ones to move to the top; the others follow as they were. Returns the whole order. A new project is listed at the top.", { idempotent: true }),
  tool("projects", "reorderWorkflows", "write", "Reorder the workflows of a project, and enable, disable or set continueOnFail on each: the order projects_run runs them in. Name only the ones to move to the front; the others follow as they were. The returned workflowOrder is the whole order. Add or remove a workflow with workflows_attachToCollection.", { idempotent: true }),
  tool("projects", "delete", "write", `Delete an empty project. One that still has workflows is refused: take them out with workflows_attachToCollection first. ${PROJECT_ID_NOTE}`, { destructive: true, idempotent: true }),
  tool("projects", "run", "write", "Run a project: its enabled workflows one after another, in the project's saved order, all against one environment (`environmentId`, or null for none). Returns at once with the project run `running`; read progress with projects_getRun. Each workflow is an ordinary run — inspect one with runs_get using its item's runId. A failed workflow stops the project unless its row has continueOnFail, and the workflows after a stop are skipped; any failure fails the project. Variables do not pass between workflows. A workflow run that would send stored secrets first waits for the user to approve it in APIWeave, exactly as runs_create does; a denial fails that workflow — tell the user, do not retry. The whole project is refused before anything is sent when any workflow it would run reads a `{{env.*}}` that is not set or a `{{secrets.*}}` that is not set or is empty, exactly as runs_create refuses one (check each with runs_checkInputs). " + PROJECT_ID_NOTE, { openWorld: true }),
  tool("projects", "getRun", "read", "Get a project run: its status, and each workflow's status (pending, running, completed, failed, cancelled, interrupted, skipped), runId and duration, in run order."),
  tool("projects", "listRuns", "read", `List a project's runs, newest first. The newest 50 finished runs of a project are kept. In a git-tracked workspace, only the open branch's runs and unlabelled ones. ${PROJECT_ID_NOTE}`),
  tool("projects", "cancelRun", "write", "Cancel a running project run: its current workflow run is cancelled and the workflows after it are skipped.", { destructive: true, idempotent: true }),
  tool("projects", "moveToWorkspace", "write", "Move a project and every workflow in it into another workspace. Each moved workflow's selected environment is cleared, and calls out to a workflow left behind lose their target; calls between workflows in this project survive. Confirm with the user before calling.", { destructive: true }),

  // Environments
  tool("environments", "list", "read", "List environments in a workspace."),
  tool("environments", "get", "read", "Get an environment by id."),
  tool("environments", "create", "write", "Create an environment. Set `baseEnvironmentId` to inherit plain variables from another environment in the same workspace."),
  tool("environments", "update", "write", "Update an environment, including its `baseEnvironmentId` (null clears inheritance).", { idempotent: true }),
  tool("environments", "setDefault", "write", "Make an environment the workspace default and clear the flag on every other environment in that workspace. The default is what a project run preselects and what the workspace repository records on its next sync; a workflow run with no environment selected still uses none. Setting `isDefault` through environments_update/create does the same.", { idempotent: true }),
  tool("environments", "delete", "write", "Delete an environment.", { destructive: true, idempotent: true }),
  tool("environments", "setVariable", "write", "Set a variable on an environment, read back as `{{env.NAME}}` — NOT `{{secrets.NAME}}`. Secrets are a separate keystore MCP cannot write to (see `secrets_list`/`secrets_resolve`); a token set here is a plain environment variable, whatever its name suggests.", { idempotent: true }),
  tool("environments", "deleteVariable", "write", "Delete a variable from an environment.", { destructive: true, idempotent: true }),
  tool("environments", "duplicate", "write", "Copy an environment — into its own workspace, or into another one with `targetWorkspaceId`. Variables and description are copied; SECRETS ARE NOT, so a copy whose requests authenticate through `{{secrets.NAME}}` has nothing to resolve until those are set again on the copy. The copy is never the workspace default, and a cross-workspace copy leaves `baseEnvironmentId` behind — a base environment must live in the same workspace as the one extending it."),
  tool("environments", "moveToWorkspace", "write", "Move an environment into another workspace. Workflows that had it selected lose that selection, environments that extend it lose the link, and it gives up its own base environment and its default flag — a workspace is the scope all three resolve in, so none can follow. Its environment-scoped secrets do travel with it. Confirm with the user before calling: moving it back does not restore the cleared references.", { destructive: true }),

  // Node presets — the workspace's reusable node configurations. Reads come back
  // through the same blanket redaction every other MCP read gets, so a preset
  // built from a real request reports `<SECRET>` for its body, URL and headers:
  // an agent can catalogue and author presets, but cannot re-emit a redacted one
  // into a workflow. Dragging a preset onto a canvas stays a desktop action.
  tool("nodePresets", "list", "read", "List a workspace's saved node presets (reusable node configurations). Config values are redacted like any other MCP read."),
  tool("nodePresets", "create", "write", "Save a reusable node preset in a workspace from a name, node type and config."),
  tool("nodePresets", "update", "write", "Update a saved node preset's name, node type or config.", { idempotent: true }),
  tool("nodePresets", "delete", "write", "Delete a saved node preset.", { destructive: true, idempotent: true }),

// Runs — history is the one query operation for workspace/workflow/status/latest
// filtering (newest first): the latest run is history with workflowId + limit 1,
// the latest failure adds status failed. Single-run reads stay granular.
  tool("runs", "create", "write", "Run a workflow — sends real HTTP requests to a real service. Waits up to waitMs (default 10s) and returns a compact summary with failure details, or terminal:false and a runId for runs_wait on deadline; a wait timeout or disconnect never cancels the run (runs_cancel does). operationId makes retries safe. A run that would send stored secrets, or a file on this computer, first waits up to 2 minutes for the user to approve it in APIWeave (status running — keep calling runs_wait); deniedByUser:true means they refused or did not answer — tell the user, do not retry. `resume` reruns part of a workflow after a fix: `{ nodeId }` starts there, `{}` reruns the steps the latest run (on the open git branch) failed. A run that would read a `{{env.*}}` that is not set (missing, or null — an empty string is sent as written) or a `{{secrets.*}}` that is not set or is empty is refused before anything is sent (a validation error naming each one), and the user is shown what is missing: set environment variables with environments_setVariable; a secret only the user can add or fill in — ask them, do not retry until they have.", { openWorld: true, resultProjection: "run", alwaysLoad: true }),
  tool("runs", "checkInputs", "read", "Check, without running, what a run of a workflow would read that has no usable value: each `{{env.NAME}}` its environment does not define or sets to null (`reason` unset; an empty string counts as set) and each `{{secrets.NAME}}` with no value, or an empty one, in the environment or workspace (`reason`: unset or empty) — in the workflow and every workflow it calls — with the steps that read it. Names only, never values. `missing` empty means runs_create will not be refused for this. Omitting selectedEnvironmentId checks the workflow's saved environment, as runs_create does.", { idempotent: true }),
  tool("runs", "wait", "read", "Wait up to waitMs (default 10000, max 30000; 0 re-reads immediately) for one run to finish, event-driven with no polling. Returns the compact final summary with failure details on completion, or the current status with terminal:false and the same runId for another wait on deadline. Cancelling the wait never cancels the run.", { idempotent: true, resultProjection: "run" }),
  tool("runs", "get", "read", "Get a metadata-only run snapshot: status, timing, per-status node counts and failed-node details (expected status, unresolved placeholders; a failed browser step adds its action, page URL and title, its own error, and a nextRead selector for its browser evidence), never per-node results — use runs_getNodeResult for evidence. `variables: true` opts into the run's stored variables — the final set once it has finished (outputMapping, aw.variables.set and extractor values; a Call workflow child run's own variables read the same way by its runId), masked like every read (a value the run resolved from a secret is <SECRET>) and bounded to 8 KiB, with entries that do not fit named in omittedVariableNames. Without the opt-in the snapshot stays metadata-only. Its `workflowRev` is the workflow `rev` this run executed (null while it waits to start), comparable with workflows_get's `rev`; expectedRevision takes the workflow's current rev, not this one.", { resultProjection: "run" }),
  tool("runs", "getNodeResult", "read", "Inspect run evidence for up to 50 nodes (nodeIds, a list; one node is a one-element list): pick sections (error, assertions, extractors, request, response, browser, call), select into the response record by extractor-grammar path, and window text previews (response bodies and a browser step's ARIA snapshot). A browser step's snapshot is first scoped — scope \"auto\" (the default) returns the open dialog if the page has one, else the main landmark, else the whole page; \"dialog\"/\"main\"/\"page\" name one — and start/end/maxBytes then window the scoped text, whose applied scope and total bytes the browser section reports. The request section has the method, the address and a preview of the body that was sent, never its headers, with values named like credentials hidden; storedTruncated says the stored body was cut, notSent that the server received nothing. Bodies and snapshots travel as capped previews with explicit truncation accounting, never whole; the page is held to 32 KiB and over-budget previews are marked budgetOmitted for a single-node refetch. A browser step reports its action, page URL and title, expected/actual values, hasScreenshot (the image itself is never in this read) and the scoped masked ARIA snapshot. A Call workflow node's `call` section reports the called workflow's child runIds — read one with runs_getNodeResult to see which step inside it failed. Unknown ids are reported as missing; skipped sections are named in omittedSections. Secret values are redacted like every other MCP read. Every executed browser step — passed or failed — keeps this evidence, so a finished run's page is readable here without replaying the workflow. screenshot: true with exactly one id in nodeIds also returns that step's screenshot as image content.", { name: "runs_getNodeResult", imageResult: true }),
  tool("browser", "inspect", "write", "Replay a workflow headless to inspect a web page: run it up to a browser step (beforeNodeId — the page as it is just before this node runs, the page the step acts on) — or all of it — and return the page it left open: URL, title and its masked ARIA snapshot (roles, accessible names, field values), scoped with `scope` (default \"auto\": the open dialog if the page has one, else the main landmark, else the whole page) and windowable with maxBytes/start/end over the scoped text. Use it before writing browser steps, to pick role/label locators from the real page instead of guessing from source. It replays every earlier node for real, so when a finished run already covers the page, read that step's stored evidence with runs_getNodeResult sections [\"browser\"] (+ screenshot:true with one nodeIds entry) instead. Sends real traffic like runs_create and records a run, and is refused like it when the workflow reads a `{{env.*}}` that is not set or a `{{secrets.*}}` that is not set or is empty; a run that would send stored secrets waits for the user's approval first (deniedByUser:true means they refused or did not answer — tell the user, do not retry). Waits up to waitMs (default 10000, max 30000): on deadline it returns terminal:false with the runId — call browser_inspect with that runId to keep waiting, which starts no run and asks for no second approval; a timeout or disconnect never cancels the run. A finished page is not consumed by reading it: it stays readable by that runId for 10 minutes after its last read, so a follow-up (another scope or byte window) costs no second run or approval. No page open (no navigate step ran yet) returns page: null. screenshot: true adds a JPEG of the viewport as image content.", { openWorld: true, imageResult: true }),
  tool("runs", "overview", "read", "What is failing in a workspace, and what ran last: every project and workflow, latest run first, each with its recent runs oldest to newest (status, start, duration, environment, who started it, failure message) and its pace (usualMs, recentMs, slower, slowerSince, failingSince, flips, flaky) — the same view as the Home page. A `skipped` mark is a project run that stopped before reaching that workflow. Defaults to the environment with the most runs this week (environmentId null covers all); runsPerWorkflow (default 5, max 30) only sets how many marks are returned: pace, flaky and failingSince always use the last 30 runs. Output grows with the number of workflows: pass workflowIds (at most 50) to read just those, which is much faster in a large workspace. Summary fields only: read a run's evidence with runs_get and runs_getNodeResult. In a git-tracked workspace, only the open branch's runs and unlabelled ones."),
  tool("runs", "history", "read", "Run history for a workspace or one workflow, newest first: runId, status, startedAt, durationMs and failedNodeCount per row (failedNodes when non-empty), never per-node results. A row that is one iteration of a data-driven or load run carries `iteration` (groupId, 1-based index, count) — a load run's iterations are ordinary runs, so the latest row can be one. Filter by workflowId or status; the latest run is limit 1, the latest failure adds status failed. In a git-tracked workspace, only the open branch's runs and unlabelled ones.", { resultProjection: "runHistory" }),
  tool("runs", "operations", "read", "Which API operations recent runs called and how fast they are: per operation (HTTP method + normalised path, from openapiMeta or the node's URL template with variables as {name}) the workflows and node ids calling it, the median latency per 3-hour slot over the last 7 days, usualMs/recentMs/slower/slowerSince by the same rule as workflow pace, and call and failure counts. Calls are mapped to operations through each workflow's current graph, and samples come from at most runsPerWorkflow (default and max 30) newest runs per workflow, so a frequently run workflow covers less than 7 days. Same environment default as runs_overview; summary fields only, never request or response bodies. Use it to find slow endpoints; read a call's evidence with runs_get and runs_getNodeResult. In a git-tracked workspace, only the open branch's runs and unlabelled ones."),
  tool("runs", "cancel", "write", "Cancel a queued or running run and return its metadata-only snapshot.", { destructive: true, idempotent: true, resultProjection: "run" }),

  // Secrets — read-only metadata surface (never plaintext, never sealed bytes)
  tool("secrets", "list", "read", "List secret metadata (names/scopes). Give only `workspaceId` for the workspace scope; an environment scope needs `scopeType: \"environment\"` and `scopeId` (the environmentId). Never returns secret values."),
  tool("secrets", "resolve", "read", "Resolve which scope a secret name binds to. Returns metadata only, never the value."),

  // Projects — export/import (references only, fail-closed on plaintext)
  tool("projects", "export", "read", "Export a project bundle (`.aweproject`) with secret references only, no values. " + PROJECT_ID_NOTE),
  tool("projects", "dryRun", "read", "Preview importing a project bundle (`.aweproject`) without writing."),
  tool("projects", "import", "write", "Import a project bundle (`.aweproject`) into a workspace."),
]

export const MCP_SERVER_INFO_TOOL = {
  name: "server_info",
  description:
    "Server name, version, transport, and the authoring guides (URI, title, description). Read `apiweave://guide/start-here` (or guides_get) before building or editing a workflow — it covers the conventions the tool schemas alone do not.",
  intent: "read",
} as const

/** The MCP tool name for a spec: `${domain}_${action}` (camelCase surface, mirrors the IPC contract). */
export function toolName(spec: McpToolSpec): string {
  return spec.name ?? `${spec.domain}_${spec.action}`
}

export function toolAnnotations(
  spec: Pick<McpToolSpec, "intent" | "destructive" | "idempotent" | "openWorld">,
): ToolAnnotations {
  return {
    readOnlyHint: spec.intent === "read",
    destructiveHint: spec.destructive ?? false,
    idempotentHint: spec.intent === "read" || (spec.idempotent ?? false),
    openWorldHint: spec.openWorld ?? false,
  }
}
