# IPC API Reference

*A tour of the typed IPC handler registry used by the renderer and the local MCP bridge, for contributors. The bridge publishes an explicit, secret-safe whitelist over these handlers rather than the complete renderer surface.*

> **This is an internal surface.** IPC channel names and payloads are not a public API and may change in any release, including a patch. The public, versioned agent surface is the MCP tool list; see the [Compatibility and Deprecation Policy](compatibility.md).

## Prerequisites

None. This is a reference doc for contributors who need to find an IPC handler or an MCP tool quickly.

## Table of Contents

- [Where to Find the Full Reference](#where-to-find-the-full-reference)
- [Surface Shape](#surface-shape)
- [MCP Naming and Exclusions](#mcp-naming-and-exclusions)
- [Handler Files](#handler-files)
- [Common Patterns](#common-patterns)
- [Versioning](#versioning)
- [Related](#related)

## Where to Find the Full Reference

The renderer talks to the main process through a single typed channel exposed by `app/electron/preload.ts`. Every IPC call is a `domain.action` name on that channel, and the handler registry routes it to the right service call. The authoritative channel list is `registerAllHandlers` in `app/core/ipc/handlers/index.ts`; the MCP-visible subset is `MCP_TOOLS` in `app/core/mcp/tools.ts`.

For the local MCP bridge, the per-tool schema is in the running server's `tools/list` response. Treat the per-tool signature as the source of truth; the surface evolves.

## Surface Shape

The surface is grouped by domain. A handler is registered as `router.register("<domain>", "<action>", …)`, so its channel is `<domain>.<action>`. There are 122 handlers in 15 domains. In the table, `*` marks a handler that `MCP_TOOLS` publishes as an MCP tool; the rest are renderer-only.

| Domain | Handlers |
|--------|----------|
| `app` | `info`, `revealDataFolder` |
| `assertions` | `suggest`\*, `validate`\*, `apply`\* |
| `branches` | `status`\*, `use`\*, `merge`\*, `delete`\* |
| `browser` | `inspect`\* |
| `canvasSettings` | `get`, `set` |
| `environments` | `create`\*, `get`\*, `list`\*, `update`\*, `setDefault`\*, `delete`\*, `duplicate`\*, `moveToWorkspace`\*, `setVariable`\*, `deleteVariable`\* |
| `grpc` | `discover`\* |
| `guides` | `get`\* |
| `nodePresets` | `create`\*, `list`\*, `update`\*, `delete`\* |
| `onboarding` | `state`, `finishSetup`, `dismissReleaseNotice`, `saveSettingForLater`, `clearSavedSetting` |
| `projects` | `create`\*, `get`\*, `list`\*, `update`\*, `reorder`\*, `reorderWorkflows`\*, `delete`\*, `moveToWorkspace`\*, `addWorkflow`, `listWorkflows`, `run`\*, `getRun`\*, `listRuns`\*, `runReport`, `runFilm`, `cancelRun`\*, `export`\*, `import`\*, `dryRun`\*, `previewPostman`, `importPostman` |
| `runs` | `create`\*, `checkInputs`\*, `createIterations`, `createLoad`, `loadResult`, `loadReport`, `wait`\*, `get`\*, `getSnapshot`, `getArtifact`, `film`, `getNodeResult`\*, `acceptSnapshot`, `history`\*, `overview`\*, `workflowDetail`, `operations`\*, `listByWorkflow`, `listByWorkspace`, `getLatest`, `getLatestFailed`, `cancel`\*, `delete`, `clearHistory`, `report` |
| `secrets` | `set`, `publicKey`, `list`\*, `delete`, `duplicate`, `moveToScope`, `resolve`\* |
| `workflows` | `create`\*, `get`\*, `nodeSchema`\*, `diagnose`\*, `debugContext`\*, `list`, `listItems`, `search`\*, `searchNodes`\*, `update`, `patch`\*, `duplicate`\*, `layout`\*, `listRevisions`\*, `getRevision`, `restoreRevision`, `delete`\*, `reorder`\*, `attachToCollection`\*, `moveToWorkspace`\*, `setEnvironment`\*, `export`, `import`, `dryRun`, `importOpenapi`\*, `importOpenapiUrl`, `importHar`, `importCurl`, `importWsdl`\*, `saveTemplates` |
| `workspaces` | `list`\*, `create`\*, `get`\*, `map`\*, `update`\*, `delete`\* |

The renderer never calls services directly. Every renderer call routes through a handler in `app/core/ipc/handlers/`, and the handler delegates to a service. The MCP bridge follows the same rule: every tool call maps to a handler, and the handler delegates to the same service.

## MCP Naming and Exclusions

A tool is named `<domain>_<action>` by default, keeping camelCase in the action: `workspaces_map`, `environments_moveToWorkspace`, `runs_getNodeResult`. Four tools carry a hand-written name because their domain reads better as part of it:

| Handler | MCP tool |
|---------|----------|
| `workflows.diagnose` | `workflow_diagnose` |
| `assertions.suggest` | `assertion_suggest` |
| `assertions.validate` | `assertion_validate` |
| `assertions.apply` | `assertion_apply` |

`server_info` is not a handler: the bridge answers it itself, with the server's name, version, transport and guide list.

The `branches.*` handlers are the reverse case: they refuse any call that is not an agent's over MCP, because the user's own window and browser use the privileged `git:*` calls instead.

The exclusions are deliberate. Most are listed with their reasons in the header of `app/core/mcp/tools.ts`. In short:

- **Keystore writes** — `secrets.set`, `secrets.delete`, `secrets.duplicate` and `secrets.moveToScope` never reach an agent. Its secret surface is the metadata reads `secrets_list` and `secrets_resolve`, and duplicate/move would carry sealed bytes between scopes.
- **Reports and artifacts** — `runs.report`, `projects.runReport` and `runs.getArtifact` return a whole report or a base64 image. An agent reads the same facts through `runs_get`, `runs_getNodeResult` and `projects_getRun`, with images as MCP image content.
- **Bulk runs** — `runs.createIterations`, `runs.createLoad`, `runs.loadResult` and `runs.loadReport` fan a workflow out across rows or thousands of parallel requests. The user starts those from **Run with data**, **Run options → Load run…**, or the CLI.
- **Snapshot acceptance** — `runs.acceptSnapshot` overwrites a baseline with a value only the user has seen.
- **History deletion** — `runs.delete` and `runs.clearHistory` are irreversible and stay in the **Runs** tab.
- **Superseded reads** — `runs.listByWorkflow`, `runs.listByWorkspace`, `runs.getLatest`, `runs.getLatestFailed`, `projects.listWorkflows` and `workflows.list` return what `runs_history` or `workflows_search` now pages.
- **Run videos and page reads** — `runs.film`, `projects.runFilm`, `runs.getSnapshot` and `runs.workflowDetail` feed the window's video player and run pages.
- **App settings** — `app.*`, `canvasSettings.*` and `onboarding.*` are the window's own settings and setup state.
- **Version restore** — `workflows.getRevision` and `workflows.restoreRevision` would hand an agent an unredacted earlier graph and let it replace the current one. An agent may list versions with `workflows_listRevisions`.
- **Whole-graph and project-centric writes** — `workflows.update` replaces the whole graph, and `projects.addWorkflow` attaches from the project side. Agents use `workflows_patch` and `workflows_attachToCollection`.
- **Import dialogs** — the parse-only `workflows.importOpenapi` and `workflows.importWsdl` are read tools. The rest of the import surface (`workflows.importOpenapiUrl`, `importHar`, `importCurl`, `import`, `export`, `dryRun`, `saveTemplates`, `projects.previewPostman`, `projects.importPostman`) writes rows, fetches remote URLs or returns a file artifact, so it stays in the renderer.

Everything a local agent must never invoke at all is off the router and lives in a privileged preload world: `mcp:*` (enable, token, approvals), `updates:*`, `agents:*`, `oauth:*`, `network:*`, the browser recorder and browser settings (only `browser.inspect` is a router handler), `storage:*`, `web:*`, `git:*`, `window:*` and the desktop controls. Each is registered on `PrivilegedCalls` (`app/core/host/privileged_calls.ts`), which serves the window and signed-in browsers and has no route from MCP, and exposed through `__APIWEAVE_MCP__`, `__APIWEAVE_UPDATES__`, `__APIWEAVE_AGENTS__`, `__APIWEAVE_OAUTH__`, `__APIWEAVE_NETWORK__`, `__APIWEAVE_BROWSER__`, `__APIWEAVE_GIT__`, `__APIWEAVE_STORAGE__`, `__APIWEAVE_WEB__` or `__APIWEAVE_DESKTOP__`, so the bridge cannot reach them.

## Handler Files

| Domain | Path | What it covers |
|-------|------|----------------|
| Workflows | `app/core/ipc/handlers/workflows.ts` | CRUD, search, node schema, diagnose, debug context, patch, duplicate, layout, sidebar order, revisions, project attachment, workspace move, selected environment |
| Imports | `app/core/ipc/handlers/imports.ts` | OpenAPI/Swagger/HAR/cURL/WSDL import, `.aweproject` and workflow export/import/dry-run, template saving |
| Runs | `app/core/ipc/handlers/runs.ts` | Create, input check, iterations, load, wait, get, node results, artifact, run video, accept snapshot, history, overview, operations, latest, cancel, delete, clear history, report |
| Projects | `app/core/ipc/handlers/projects.ts` | CRUD, sidebar and run order, membership, project runs, run report, run video, `.aweproject` export/import/dry run, Postman preview/import |
| Environments | `app/core/ipc/handlers/environments.ts` | CRUD, default, duplicate, workspace move, variable set/delete |
| Node presets | `app/core/ipc/handlers/node-presets.ts` | Create, list, update, delete; config canonicalised and validated per node type |
| Secrets | `app/core/ipc/handlers/secrets.ts` | Metadata list/resolve, sealed-box set, delete, duplicate, scope move, public key |
| Assertions | `app/core/ipc/handlers/assertions.ts` | Suggest, validate, and apply assertion rules |
| Workspaces | `app/core/ipc/handlers/workspaces.ts` | List, get, create, update, delete, workspace map |
| Branches | `app/core/ipc/handlers/branches.ts` | The branch tools for agents: status, open or start, merge into main, delete a merged branch |
| Canvas settings | `app/core/ipc/handlers/canvas_settings.ts` | Read and save the canvas preferences |
| Onboarding | `app/core/ipc/handlers/onboarding.ts` | Setup checklist state, the What's new notice and settings saved for later |
| Browser | `app/core/ipc/handlers/browser.ts` | `browser.inspect`: replay a workflow headless and return the page it left open |
| gRPC | `app/core/ipc/handlers/grpc.ts` | `grpc.discover`: reflection or inline `.proto` files in, services and methods out |
| Guides | `app/core/ipc/handlers/guides.ts` | `guides.get`: one authoring guide by slug, for clients that cannot read MCP resources |
| App | `app/core/ipc/handlers/app.ts` | `app.info` and `app.revealDataFolder`, registered only when there is an Electron app to describe |
| Common | `app/core/ipc/handlers/common.ts` | Shared types, error shapes, helpers |
| Index | `app/core/ipc/handlers/index.ts` | Registration entry point for `registerAllHandlers` |

## Common Patterns

**Authentication.** There is no per-call auth between the renderer and the main process. The preload script is the only bridge: the renderer cannot call arbitrary Node.js APIs. The desktop app is single-user on this machine; work is organized into local workspaces. The MCP bridge uses a per-install bearer token that can be regenerated from Settings; see [MCP Integration](../features/mcp-integration.md).

**Result envelope.** Every call resolves to a result envelope. Success is `{"ok": true, "data": ...}`; a failure the caller can act on is `{"ok": false, "error": {"code": "...", "message": "...", "details": ...}}`, where `details` is optional (for a validation failure it holds the schema issues). The contract has four codes: `not_found`, `validation`, `conflict`, and `denied`. Any other failure is an internal bug: it is logged and the call is rejected rather than returned as one of the four codes. HTTP status codes appear only at the MCP transport boundary, where the HTTP server maps failures onto statuses such as 400, 401, 403, 404, 405, 413, and 503.

**Write-only secrets.** Secret write channels accept a Libsodium sealed-box payload encrypted against the install's public key. The plaintext value never crosses the IPC boundary. Secret read channels return metadata only. There is no API to read a stored secret value back.

**Streamed events.** The runner publishes progress events to the renderer over a separate IPC channel. The renderer subscribes once on mount and unsubscribes on unmount. The renderer does not poll for status.

The same run transitions also reach MCP through a shared event broker: a session client that subscribes to the run resource receives `notifications/resources/updated` change signals and re-reads the snapshot, while simpler clients re-read the metadata-only `runs_get` tool while a run is active.

**Rate limits.** None at the IPC layer. The local MCP bridge has no call-rate limit, but it requires bearer authentication, validates browser origins, and rejects request bodies above 10 MB.

## Versioning

The IPC channel is internal and unversioned. Handler names and payloads change whenever the renderer needs them to, with no deprecation window, because the renderer and the main process always ship together. Build against the MCP tools instead: their names, arguments and results are the public contract described in the [Compatibility and Deprecation Policy](compatibility.md).

## Related

- [Documentation Hub](../README.md)
- [Architecture Reference](architecture.md)
- [Node Reference](../features/nodes/README.md)
- [Projects](../features/projects.md)
- [Environments and Secrets](../features/environments-and-secrets.md)
- [MCP Integration](../features/mcp-integration.md)
