# Import OpenAPI, HAR, cURL and WSDL

*How to turn an API description, a browser capture or a copied command into request templates and workflows. Covers both import surfaces, the environment-linked OpenAPI refresh, and the drift warning on nodes.*

## Prerequisites

- [Concepts](../getting-started/concepts.md) for the Environment, Workflow and Node terms used here.
- [The Canvas](canvas.md) so the canvas toolbar and the **Add nodes** panel are familiar.
- [Environments and Secrets](environments-and-secrets.md), because the environment-linked refresh reads the **Swagger doc URL** field.
- For a Postman collection, read [Migrate from Postman](../guides/migrating-from-postman.md) instead.

## Table of Contents

- [Two Import Surfaces](#two-import-surfaces)
- [Import to Add Nodes](#import-to-add-nodes)
  - [OpenAPI](#openapi)
  - [HAR](#har)
  - [cURL](#curl)
  - [WSDL](#wsdl)
- [The Sidebar Import Menu](#the-sidebar-import-menu)
  - [In Workflows](#in-workflows)
  - [In Projects](#in-projects)
  - [Import OpenAPI](#import-openapi)
  - [Import HAR File](#import-har-file)
  - [Import cURL Commands](#import-curl-commands)
- [Your Own Values in an Imported File](#your-own-values-in-an-imported-file)
- [Environment-Linked OpenAPI Sync](#environment-linked-openapi-sync)
  - [Pin the Spec URL on an Environment](#pin-the-spec-url-on-an-environment)
  - [Refresh from OpenAPI Spec](#refresh-from-openapi-spec)
  - [Drag Templates onto the Canvas](#drag-templates-onto-the-canvas)
- [The Check the API Warning](#the-check-the-api-warning)
- [Response Schema Checks](#response-schema-checks)
- [Multi-Definition Swagger UI](#multi-definition-swagger-ui)
- [Supported Versions](#supported-versions)
- [Troubleshooting](#troubleshooting)
- [Related](#related)

## Two Import Surfaces

APIWeave imports API descriptions from two places. They do different jobs, and the labels are different.

| Surface | Where it is | What it creates |
| --- | --- | --- |
| Canvas toolbar **Import** | The toolbar above the canvas, tooltip **Import nodes**, or **Import nodes** in the **⋯** menu | Opens **Import to add nodes**. Saves request templates into the workflow you have open and shows them in **Add nodes**. |
| Sidebar header **Import** | The button beside **New workflow** or **New project** in the sidebar | A workflow, a project, or a palette group, depending on the item you choose. |

Use the canvas panel when you are building a workflow and want the requests attached to it. Use the sidebar when you are bringing in a whole workflow or project, or when you want a preview before adding anything.

## Import to Add Nodes

Click **Import** in the canvas toolbar. The tooltip reads **Import nodes**. The **Import to add nodes** dialog has four tabs: **OpenAPI**, **HAR**, **cURL** and **WSDL**.

This panel has no preview. You choose a file or paste text, click **Add to nodes**, and the dialog reports what it found. The imported requests are saved into the open workflow's templates and appear in **Add nodes** as a group. The group title is fixed per tab.

The success message reads `N request(s) saved and added to Add nodes panel`, or `N SOAP request(s) saved and added to Add nodes panel` on the **WSDL** tab, and the dialog closes after about two seconds. When you reopen the workflow later, its saved templates appear under **Workflow templates**, not under the tab's original group name.

### OpenAPI

1. Click **Import** in the canvas toolbar and keep the **OpenAPI** tab.
2. Upload a `.json`, `.yaml` or `.yml` file, or paste the document into **Or paste OpenAPI spec**.
3. Leave **Sanitize secrets** on, or turn it off to keep credential-shaped values exactly as the spec has them.
4. Click **Add to nodes**.

The requests land in the **OpenAPI requests** group. If the document cannot be read, the dialog reports the parser's message, such as `OpenAPI spec contains no paths`.

![Import to add nodes on the OpenAPI tab, adding the spec's requests to Add nodes](https://apiweave.app/media/docs/import-openapi-add-to-nodes.webp)

### HAR

1. Click **Import** in the canvas toolbar and switch to the **HAR** tab.
2. Upload a `.json` or `.har` file, or paste the capture into **Or paste HAR content**.
3. Leave **Sanitize secrets** on, or turn it off to keep the captured values.
4. Click **Add to nodes**.

The requests land in the **HAR requests** group. A HAR with no entries reports `HAR file contains no entries`.

### cURL

1. Click **Import** in the canvas toolbar and switch to the **cURL** tab.
2. Paste one or more commands into **cURL commands**. Separate commands with `&&` or a new line.
3. Leave **Sanitize secrets** on, or turn it off.
4. Click **Add to nodes**.

The requests land in the **cURL requests** group. The tab parses commands only; it does not create a workflow. Text that holds no command reports `No valid curl commands found`.

```bash
curl -X GET "https://api.example.com/users" \
  -H "Authorization: Bearer token123"

curl -X POST "https://api.example.com/users" \
  -H "Content-Type: application/json" \
  -d '{"name": "Ada"}'
```

### WSDL

1. Click **Import** in the canvas toolbar and switch to the **WSDL** tab.
2. Upload a `.wsdl` or `.xml` file, or paste the document into **WSDL**.
3. Click **Add to nodes**.

Each SOAP operation becomes one POST node that sends an envelope skeleton to the address its port declares. The operations land in the **WSDL operations** group. A document with no callable operation reports **No operations found** with the text `The WSDL declares no SOAP operation with an address`. There is no sanitize option on this tab.

The WSDL tab imports WSDL 1.1. A SOAP body, its Content-Type and the action header are described in [HTTP Request Node](nodes/http.md#soap).

## The Sidebar Import Menu

In the **Workflows** and **Projects** sections, the sidebar header has an **Import** button. Its menu depends on the section that is open.

### In Workflows

| Menu item | Dialog | Result |
| --- | --- | --- |
| **Workflow** | **Workflow export / import**, **Import** tab | A workflow in the current workspace. |
| **HAR file** | **Import HAR file** | A palette group for this window. |
| **OpenAPI** | **Import OpenAPI** | A palette group for this window. |
| **cURL** | **Import cURL commands** | A workflow, either new or appended to one you pick. |

The HAR and OpenAPI dialogs add their group to **Add nodes** but do not attach it to a workflow. The group lives in the window's palette state, so it is gone after you close the app. The canvas toolbar panel is the way to save templates into a workflow.

### In Projects

| Menu item | Dialog tab | Result |
| --- | --- | --- |
| **Project (.aweproject)** | **Import project** | A new project, or the bundle's workflows in an existing one. |
| **HAR file** | **HAR file** | A workflow in the project you pick, holding the capture's requests as templates. |
| **OpenAPI** | **OpenAPI** | A workflow in the project you pick, holding the spec's operations as templates. |
| **cURL** | **cURL** | A workflow in the project you pick, holding the parsed commands as nodes. |
| **Postman** | **Postman** | A new project. See [Migrate from Postman](../guides/migrating-from-postman.md). |

All of these tabs live in one dialog, so you can switch tabs after opening it. The **HAR file**, **OpenAPI** and **cURL** tabs require a target project and a file or command before **Import to project** is enabled. The three imports create a new workflow; an existing workflow is not changed.

The **Import project** tab accepts a `.aweproject` file or pasted JSON, offers **Validate** for a dry-run report, and lets you choose **Create new project** or **Import to existing project** before **Import project**.

### Import OpenAPI

The sidebar **OpenAPI** dialog is the one with the preview and the filtering options. It accepts `.json` only.

1. Pick a file with **Drag & drop an OpenAPI JSON file, or click to browse**.
2. Once the file loads, type a URL into **Custom base URL (optional)** if you do not want the document's own server. Leave **Sanitize sensitive headers (Authorization, API keys)** on to replace credential-shaped header values with `[FILTERED]`.
3. Leave **Add schema assertions: check each response body against the spec's schema for its status** on to attach response schemas, and optionally name the group in **Palette group title (optional)**.
4. Click **Preview**. The preview shows the API title and version, endpoint and node counts, and a sample of the first endpoints.
5. **Base URL (server)** appears after that preview when the document declares servers, and **Filter by tags (select to import only specific tags)** appears when its operations carry tags. Pick a server or tags, then click **Preview** again. With no tags selected, all endpoints import.
6. Click **Add to nodes**.

The group is named after **Palette group title** with the request count, or `@<file name without extension> (<count>)` when you leave the field empty. If you change the file, URL, tags, sanitize setting or schema setting after a preview, **Add to nodes** disables until you preview again.

### Import HAR File

1. Pick a `.har` or `.json` file with **Drag & drop a HAR file, or click to browse**.
2. Leave **Sanitize sensitive headers (Authorization, API keys, etc.)** on.
3. Click **Preview**. It shows total requests, nodes, edges and the first requests with their timings.
4. Optionally set **Palette group title (optional)**.
5. Click **Add to nodes**.

The group is named after the title with the request count, or `@<file name without extension> (<count>)` when the field is empty. Clicking **Add to nodes** before a preview reports `Please run Preview first`.

### Import cURL Commands

1. Drop a `.txt`, `.sh` or `.curl` file, or paste into **Or paste cURL commands here:**. **Paste sample** fills the box with a sample command, and **Clear** empties it.
2. Choose **Destination workflow**. The default, **+ Create new workflow**, creates a workflow. Any other choice appends the requests to that workflow, and the hint changes to **Will append to selected workflow**.
3. Leave **Sanitize sensitive headers (API keys, tokens, etc.)** on.
4. Click **Preview** to see the workflow name, node count and edge count.
5. Click **Import as workflow**.

A new workflow is named `Imported from curl - <date time>`. An append chains the new requests after the workflow's last node, and before its End node when it has one. A new workflow is arranged with your default layout, set in **Settings › Canvas**; a workflow that already has a layout is arranged again with it. Empty input reports `Please enter a cURL command`.

## Your Own Values in an Imported File

A HAR, OpenAPI, Swagger, WSDL or Postman file can hold a placeholder that reads one of your own values: `{{secrets.…}}`, `{{env.…}}`, `{{variables.…}}`, `{{data.…}}`, or the result of an earlier step. A bare `{{name}}` is one too, because a run fills it with the answer of a step called `name`. Only a function, such as `{{uuid()}}`, makes its own value. A run would put your value in the placeholder's place and send it to that request's server, so an import does not take such a placeholder over by itself.

The dialog lists each one under **This file asks for your own values**, with the parts of the requests that use it and the servers it is sent to. For an OAuth 2.0 secret that is the token server. Where the file does not settle which server is asked, for example because a placeholder stands in the server part of the address, the line says **server unknown**. Nothing is ticked. Tick what you expect the file to use. The choice holds for this one import. On a tab without a preview, the first click on **Add to nodes** or **Import to project** shows the list, and the second click imports.

What you leave unticked is written as `[not imported: name]`, for example `[not imported: secrets.API_TOKEN]`. Nothing fills that text in. Replace it on the node if you want the value after all.

An address you type yourself into **Custom base URL** stays as you typed it. A Postman collection's own variables, such as `{{baseUrl}}`, are converted as before, and so is every other bare name in a collection. A secret you already have is used by an imported collection only when you tick it.

The environment-linked refresh below and the MCP import tools have no one to ask: they take none over. A pasted cURL command, a workflow file, a project bundle and a workspace from git keep their placeholders as written.

## Environment-Linked OpenAPI Sync

An environment can carry the URL of one OpenAPI or Swagger document. When a workflow selects that environment, APIWeave fetches the document and turns its operations into request templates. This is the only import that stays linked to a source, and the only one that flags nodes when the source changes.

### Pin the Spec URL on an Environment

1. Open **Settings** and choose **Environments**.
2. Create an environment or open one.
3. Paste the document URL into **Swagger doc URL** and save.

Both a direct document and a Swagger UI page are accepted:

```text
Direct spec:             https://api.example.com/v3/api-docs
Direct spec:             https://api.example.com/swagger/v1/swagger.json
Swagger UI page:         https://api.example.com/swagger-ui/index.html
Swagger UI page:         https://api.example.com/webjars/swagger-ui/index.html
```

The URL must be reachable from the desktop app, not only from your browser. See [Environments and Secrets](environments-and-secrets.md#swagger-doc-url) for the field itself.

### Refresh from OpenAPI Spec

1. Open a workflow and pick the environment in the canvas toolbar.
2. APIWeave fetches the document and adds a group named `Swagger: <Environment Name>` to **Add nodes**.
3. The toolbar shows **Refresh from OpenAPI spec** only when the selected environment has a non-empty **Swagger doc URL**. Click it to fetch the document again.
4. A manual refresh shows a `Swagger refreshed: N endpoints.` toast when it finishes, or `Swagger refreshed: N endpoints from M definitions.` when it imported from several definitions. If a definition could not be read while others imported, a warning toast follows: `Swagger refresh partial: N definition(s) failed to import.`

The automatic fetch on selecting an environment can reuse a result fetched in the last five minutes. The **Refresh from OpenAPI spec** button always fetches. Switching to an environment without a URL removes the group.

### Drag Templates onto the Canvas

1. Open **Add nodes** from the plus button at the bottom-right of the canvas.
2. Find the `Swagger: <Environment Name>` group.
3. Drag a template onto the canvas. It arrives with the method, path, parameters and example body from the operation, and the base URL the document declares (its first server for OpenAPI 3).

Placeholders such as `{{env.BASE_URL}}` and `{{secrets.API_KEY}}` work in every field. The imported URL is not rewritten to an environment variable, so point it at the right host or replace it with a placeholder.

A refresh adds or updates the templates. It never overwrites a node you already placed or edited. It takes over none of the [values of your own](#your-own-values-in-an-imported-file) that the document asks for, and a notice names them. Treat the templates as a starting point: add auth, extractors and assertions as you would on any HTTP request node.

## The Check the API Warning

A refresh compares the fetched document with the HTTP request nodes on the canvas that carry OpenAPI metadata. When a node no longer matches the fetched document, a warning sign appears in its header. Hovering it reads **Check the API**; clicking it opens **Swagger warning**.

The popover shows one of three messages, prefixed with the definition name when the document came from a multi-definition page:

```text
Endpoint changed in Swagger docs (GET /orders -> GET /v2/orders).
Method mismatch for /orders. Available method(s): GET, POST.
Endpoint no longer found in Swagger docs (GET /orders).
```

It also shows **Refreshed**, the time of the last refresh, and **Source**, a link to the document URL. The badge is a drift signal, not an automatic edit. Reconcile the node yourself: rename the path, add or remove a parameter, or keep the old call on purpose.

![Clicking Refresh from OpenAPI spec, then a warning sign on the node whose endpoint changed](https://apiweave.app/media/docs/checks-drift-refresh.webp)

The comparison only covers nodes with OpenAPI metadata. Templates from the sidebar **Import OpenAPI** dialog drop that metadata, so their nodes never show the warning. HAR, cURL and WSDL templates have no OpenAPI metadata either.

## Response Schema Checks

An OpenAPI import attaches each operation's response contract when **Add schema assertions** is on, which is the default. For every documented status with a JSON body (`application/json`, or a `+json` type such as `application/problem+json`), the schema is stored on the node as `responseSchemas`, keyed `200`, `4XX` or `default` as the spec keys it.

When the request runs, the body must match the schema for the status it got, in this order: exact code, then class, then `default`. The node's **Contract check → Mode** starts at **Default (fail for imported endpoints)**: on a node that carries OpenAPI metadata that means `fail`, and on a node without the metadata it means `off`. **Off**, **Warn** and **Fail** override it. A status the spec does not document is a contract violation too when the check is on. The full check is described under [Response contract checks](nodes/http.md#response-contract-checks).

The canvas **Import to add nodes** panel and the environment-linked refresh keep OpenAPI metadata on their templates, so a node dragged from either fails on a mismatch by default. The sidebar **Import OpenAPI** dialog attaches the schemas but drops the metadata, so a node dragged from its group starts at `off`; set **Contract check → Mode** to **Fail** or **Warn** on that node.

The schemas are copied at import, not linked. Every local `$ref` is resolved into the schema's own `$defs`, so the workflow keeps validating if the document moves. OpenAPI 3.0 and Swagger 2.0 schemas are converted to JSON Schema 2020-12; OpenAPI 3.1 is JSON Schema already. A `$ref` to another file is not fetched, and a converted schema over 256 KB is not attached.

The canvas **Import to add nodes** panel has no schema toggle, so the OpenAPI tab there always attaches schemas. The sidebar **Import OpenAPI** dialog has the **Add schema assertions** toggle. The environment-linked refresh always attaches them.

## Multi-Definition Swagger UI

A Swagger UI page can advertise several API definitions, as a gateway often does. APIWeave discovers every definition the page lists and imports the operations from each.

- All readable definitions are imported into the one `Swagger: <Environment Name>` group.
- A merged import prefixes each template label with the definition name in brackets, such as `[Orders] [GET] List orders`, and the **Swagger warning** uses the same name as a prefix.
- A definition that cannot be read is skipped while the others import, and the refresh says so: the `Swagger refreshed: …` toast reports what did import, followed by `Swagger refresh partial: 1 definition failed to import.` When every definition fails, the refresh shows the parser's error instead.

If one definition keeps failing, paste its direct document URL into **Swagger doc URL** instead of the Swagger UI page. A direct URL skips discovery.

## Supported Versions

| Spec version | Supported |
| --- | --- |
| OpenAPI 3.0 and 3.1 | Yes |
| Swagger 2.0 | Yes |
| Swagger 1.0 | No. It has no `paths` document to import. Migrate the source to OpenAPI 3.x, or ask the API team for a 2.0 or 3.x document. |

The canvas toolbar's **OpenAPI** tab accepts JSON and YAML. The sidebar **Import OpenAPI** dialog accepts JSON. The environment-linked refresh accepts either document format and either a direct document URL or a Swagger UI page.

## Troubleshooting

- **If Refresh from OpenAPI spec is missing from the canvas toolbar**, the selected environment has no **Swagger doc URL**. Open **Settings › Environments**, paste the URL into the field, save, and select the environment again. The button appears only when that field is filled.
- **If a refresh reports `Failed to fetch …`**, confirm the URL starts with `http://` or `https://` and that the desktop app can reach the host. If a Swagger UI page fails, try the direct document URL for the same service.
- **If a refresh finds no document**, it reports `No OpenAPI/Swagger spec found at URL and no spec URLs discovered`. Point **Swagger doc URL** at the document itself, such as `/v3/api-docs`, or at a Swagger UI page that exposes its config.
- **If only some definitions import**, one definition is failing while the others succeed. The warning toast says how many failed; point the environment at the failing definition's direct URL to isolate it.
- **If a Check the API warning stays on a node**, the node really differs from the refreshed document. Open the warning for the reason, then update the node or accept the drift.
- **If a schema check fails after import**, the response body does not match the documented status. Read the violation in the node output, or set **Contract check → Mode** to **Warn** while you fix the response.
- **If the canvas OpenAPI tab reports `OpenAPI spec contains no paths`**, the file is not a document with operations. Check that it has a top-level `openapi` or `swagger` key and a `paths` object.
- **If the sidebar OpenAPI dialog reports `Please upload a JSON file (.json)`**, convert the YAML document to JSON or use the canvas **OpenAPI** tab, which accepts YAML.
- **If a request template disappears after you restart the app**, it came from a sidebar **HAR file** or **OpenAPI** import. Those groups belong to the window. Use the canvas **Import** panel to save templates into the workflow, or import again.
- **If a HAR import reports `HAR file contains no entries`**, the capture has an empty `log.entries` array. Record the traffic again and export a fresh HAR.
- **If a cURL import reports `No valid curl commands found`**, check that each command starts with `curl` and that commands are separated by `&&` or a new line.
- **If a WSDL import reports `The WSDL declares no SOAP operation with an address`**, the document has no callable `soap:address`. Check the WSDL with the service owner.

## Related

- [HTTP Request Node](nodes/http.md) for the HTTP request node, SOAP bodies, `responseSchemas` and the **Add nodes** panel.
- [Environments and Secrets](environments-and-secrets.md) for the **Swagger doc URL** field and environment management.
- [Migrate from Postman](../guides/migrating-from-postman.md) for a Postman collection and its environment.
- [Projects](projects.md) for `.aweproject` export and import.
